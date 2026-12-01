"""SpendWise: Flask application, pages and REST API."""

import csv
import io
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from flask import Flask, Response, jsonify, render_template, request

from db import get_connection, init_db

app = Flask(__name__)

# Create the database tables if they don't exist.
init_db()

CATEGORIES = [
    "Food", "Transport", "Shopping", "Bills",
    "Entertainment", "Health", "Other",
]
PERIODS = ("all", "month", "last30", "year")
SORT_COLUMNS = {"date": "expense_date", "amount": "amount", "category": "category"}
MAX_AMOUNT = Decimal("100000000")


@app.context_processor
def inject_categories():
    """Make the category list available to every template."""
    return {"categories": CATEGORIES}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def api_error(message, status=400):
    return jsonify({"error": message}), status


def rounded(value):
    """Round SQL sums to two decimals (SQLite returns floats)."""
    return round(float(value or 0), 2)


def month_start(day):
    return day.replace(day=1)


def shift_month(day, delta):
    """Return the first day of the month `delta` months from `day`."""
    index = day.year * 12 + (day.month - 1) + delta
    return date(index // 12, index % 12 + 1, 1)


def period_bounds(period, today):
    """Return (start, end_exclusive) as ISO strings; None means unbounded."""
    if period == "month":
        return month_start(today).isoformat(), shift_month(today, 1).isoformat()
    if period == "last30":
        return (
            (today - timedelta(days=29)).isoformat(),
            (today + timedelta(days=1)).isoformat(),
        )
    if period == "year":
        return (
            date(today.year, 1, 1).isoformat(),
            date(today.year + 1, 1, 1).isoformat(),
        )
    return None, None


def range_filter(start, end):
    """Build a parameterized WHERE clause for an expense_date range."""
    clauses, params = ["1=1"], []
    if start:
        clauses.append("expense_date >= ?")
        params.append(start)
    if end:
        clauses.append("expense_date < ?")
        params.append(end)
    return " AND ".join(clauses), params


def parse_amount(value, limit=MAX_AMOUNT):
    """Return a positive Decimal with at most two decimals, or raise ValueError."""
    if isinstance(value, bool):
        raise ValueError
    try:
        amount = Decimal(str(value))
    except InvalidOperation:
        raise ValueError
    if (
        not amount.is_finite()
        or amount <= 0
        or amount >= limit
        or amount.as_tuple().exponent < -2
    ):
        raise ValueError
    return amount


def clean_category(value):
    """Return a trimmed category or None when it is invalid."""
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or len(value) > 50:
        return None
    return value


def validate_expense(data):
    """Validate an expense payload.

    Returns (values, None) on success or (None, error_message) on failure.
    Used by both POST and PUT so the two always apply the same rules.
    """
    if not isinstance(data, dict):
        return None, "JSON data must be an object."

    for field in ("amount", "category", "expense_date"):
        if field not in data:
            return None, f"Missing required field: {field}"

    try:
        amount = parse_amount(data["amount"])
    except ValueError:
        return None, "Amount must be positive and have at most two decimal places."

    category = data["category"]
    if not isinstance(category, str) or not category.strip():
        return None, "Category must be a non-empty string."
    category = category.strip()
    if len(category) > 50:
        return None, "Category must be 50 characters or fewer."

    description = data.get("description")
    if description is None:
        description = ""
    if not isinstance(description, str):
        return None, "Description must be a string."
    description = description.strip()
    if len(description) > 255:
        return None, "Description must be 255 characters or fewer."

    raw_date = data["expense_date"]
    try:
        if not isinstance(raw_date, str):
            raise ValueError
        expense_date = date.fromisoformat(raw_date)
        if expense_date.isoformat() != raw_date:
            raise ValueError
    except ValueError:
        return None, "Date must use YYYY-MM-DD format."

    return {
        "amount": str(amount),
        "category": category,
        "description": description,
        "expense_date": expense_date.isoformat(),
    }, None


def valid_iso_date(value):
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def expense_query(args):
    """Build the WHERE/ORDER BY parts for the expense list and CSV export."""
    clauses, params = [], []

    query = (args.get("q") or "").strip()
    if query:
        escaped = (
            query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        )
        clauses.append(
            "(description LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')"
        )
        params += [f"%{escaped}%", f"%{escaped}%"]

    category = (args.get("category") or "").strip()
    if category:
        clauses.append("category = ?")
        params.append(category)

    start = (args.get("start") or "").strip()
    if start:
        if not valid_iso_date(start):
            raise ValueError("Start date must use YYYY-MM-DD format.")
        clauses.append("expense_date >= ?")
        params.append(start)

    end = (args.get("end") or "").strip()
    if end:
        if not valid_iso_date(end):
            raise ValueError("End date must use YYYY-MM-DD format.")
        clauses.append("expense_date <= ?")
        params.append(end)

    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""

    column = SORT_COLUMNS.get(args.get("sort"), "expense_date")
    direction = "ASC" if args.get("order") == "asc" else "DESC"
    order = f"ORDER BY {column} {direction}, id DESC"

    return where, params, order


def fetch_expenses(args):
    where, params, order = expense_query(args)
    with get_connection() as connection:
        return connection.execute(
            f"""
            SELECT id, amount, category, description,
                   expense_date, created_at
            FROM expenses
            {where}
            {order}
            """,
            params,
        ).fetchall()


def spreadsheet_safe(text):
    """Stop spreadsheet apps from running text that starts like a formula."""
    text = text or ""
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------

@app.route("/")
def dashboard():
    return render_template("dashboard.html")


@app.route("/expenses")
def expenses_page():
    return render_template("expenses.html")


@app.route("/insights")
def insights_page():
    return render_template("insights.html")


@app.route("/budgets")
def budgets_page():
    return render_template("budgets.html")


# ---------------------------------------------------------------------------
# Expenses API
# ---------------------------------------------------------------------------

@app.route("/api/expenses", methods=["GET"])
def get_expenses():
    """List expenses. Optional filters: q, category, start, end, sort, order."""
    try:
        rows = fetch_expenses(request.args)
    except ValueError as error:
        return api_error(str(error))
    return jsonify([dict(row) for row in rows])


@app.route("/api/expenses/export.csv", methods=["GET"])
def export_expenses():
    """Download the (optionally filtered) expense list as CSV."""
    try:
        rows = fetch_expenses(request.args)
    except ValueError as error:
        return api_error(str(error))

    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["id", "date", "category", "description", "amount"])
    for row in rows:
        writer.writerow([
            row["id"],
            row["expense_date"],
            spreadsheet_safe(row["category"]),
            spreadsheet_safe(row["description"]),
            f"{float(row['amount']):.2f}",
        ])

    filename = f"spendwise-expenses-{date.today().isoformat()}.csv"
    return Response(
        "\ufeff" + buffer.getvalue(),  # BOM so Excel reads UTF-8 correctly
        mimetype="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.route("/api/expenses", methods=["POST"])
def add_expense():
    if not request.is_json:
        return api_error("Request must contain JSON data.", 415)

    values, problem = validate_expense(request.get_json(silent=True))
    if problem:
        return api_error(problem)

    with get_connection() as connection:
        cursor = connection.execute(
            """
            INSERT INTO expenses
                (amount, category, description, expense_date)
            VALUES (?, ?, ?, ?)
            """,
            (
                values["amount"],
                values["category"],
                values["description"],
                values["expense_date"],
            ),
        )
        row = connection.execute(
            "SELECT * FROM expenses WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()

    return jsonify(dict(row)), 201


@app.route("/api/expenses/<int:expense_id>", methods=["PUT"])
def update_expense(expense_id):
    if not request.is_json:
        return api_error("Request must contain JSON data.", 415)

    values, problem = validate_expense(request.get_json(silent=True))
    if problem:
        return api_error(problem)

    with get_connection() as connection:
        cursor = connection.execute(
            """
            UPDATE expenses
            SET amount = ?, category = ?, description = ?, expense_date = ?
            WHERE id = ?
            """,
            (
                values["amount"],
                values["category"],
                values["description"],
                values["expense_date"],
                expense_id,
            ),
        )
        if cursor.rowcount == 0:
            return api_error("Expense not found.", 404)

    return jsonify({"message": "Expense updated successfully."}), 200


@app.route("/api/expenses/<int:expense_id>", methods=["DELETE"])
def delete_expense(expense_id):
    with get_connection() as connection:
        cursor = connection.execute(
            "DELETE FROM expenses WHERE id = ?", (expense_id,)
        )
        if cursor.rowcount == 0:
            return api_error("Expense not found.", 404)

    return jsonify({
        "message": "Expense deleted successfully.",
        "id": expense_id,
    }), 200


# ---------------------------------------------------------------------------
# Summary API
# ---------------------------------------------------------------------------

@app.route("/api/summary", methods=["GET"])
def get_summary():
    """Spending summary.

    ?period=all|month|last30|year controls the period-scoped fields
    (category_totals, period_*, daily_average, top_expenses).
    The all-time, this-month and trend fields are always included.
    """
    period = request.args.get("period", "all")
    if period not in PERIODS:
        return api_error("Period must be one of: all, month, last30, year.")

    today = date.today()
    this_month = month_start(today)
    next_month = shift_month(today, 1)
    previous_month = shift_month(today, -1)
    start, end = period_bounds(period, today)
    where, params = range_filter(start, end)
    month_where, month_params = range_filter(
        this_month.isoformat(), next_month.isoformat()
    )

    with get_connection() as connection:
        overall = connection.execute(
            """
            SELECT COALESCE(SUM(amount), 0) AS total_spending,
                   COUNT(*) AS expense_count
            FROM expenses
            """
        ).fetchone()

        monthly = connection.execute(
            f"SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE {month_where}",
            month_params,
        ).fetchone()

        previous = connection.execute(
            """
            SELECT COALESCE(SUM(amount), 0) AS total FROM expenses
            WHERE expense_date >= ? AND expense_date < ?
            """,
            (previous_month.isoformat(), this_month.isoformat()),
        ).fetchone()

        month_categories = connection.execute(
            f"""
            SELECT category, SUM(amount) AS total FROM expenses
            WHERE {month_where}
            GROUP BY category ORDER BY total DESC
            """,
            month_params,
        ).fetchall()

        stats = connection.execute(
            f"""
            SELECT COALESCE(SUM(amount), 0) AS total,
                   COUNT(*) AS count,
                   MIN(expense_date) AS first_date
            FROM expenses WHERE {where}
            """,
            params,
        ).fetchone()

        categories = connection.execute(
            f"""
            SELECT category, SUM(amount) AS total FROM expenses
            WHERE {where}
            GROUP BY category ORDER BY total DESC
            """,
            params,
        ).fetchall()

        top_expenses = connection.execute(
            f"""
            SELECT id, amount, category, description, expense_date
            FROM expenses WHERE {where}
            ORDER BY amount DESC, expense_date DESC, id DESC
            LIMIT 5
            """,
            params,
        ).fetchall()

        trend_rows = connection.execute(
            """
            SELECT substr(expense_date, 1, 7) AS month, SUM(amount) AS total
            FROM expenses
            WHERE expense_date >= ? AND expense_date < ?
            GROUP BY month
            """,
            (shift_month(today, -5).isoformat(), next_month.isoformat()),
        ).fetchall()

    # Daily average over the days of the period that have already passed.
    if period == "all":
        first_day = (
            min(date.fromisoformat(stats["first_date"]), today)
            if stats["first_date"] else today
        )
    else:
        first_day = date.fromisoformat(start)
    days = max((today - first_day).days + 1, 1)
    if period == "last30":
        days = 30

    period_total = rounded(stats["total"])
    period_count = stats["count"]

    month_total = rounded(monthly["total"])
    previous_total = rounded(previous["total"])
    change = (
        round((month_total - previous_total) / previous_total * 100)
        if previous_total > 0 else None
    )

    trend_totals = {row["month"]: row["total"] for row in trend_rows}
    trend = []
    for offset in range(-5, 1):
        key = shift_month(today, offset).strftime("%Y-%m")
        trend.append({"month": key, "total": rounded(trend_totals.get(key))})

    return jsonify({
        # All-time and current-month figures (always present).
        "total_spending": rounded(overall["total_spending"]),
        "expense_count": overall["expense_count"],
        "monthly_spending": month_total,
        "month": this_month.strftime("%Y-%m"),
        "previous_month": previous_month.strftime("%Y-%m"),
        "previous_month_spending": previous_total,
        "month_change_pct": change,
        "month_category_totals": [
            {"category": row["category"], "total": rounded(row["total"])}
            for row in month_categories
        ],
        "monthly_trend": trend,
        # Figures for the requested period.
        "period": period,
        "period_total": period_total,
        "period_count": period_count,
        "period_average": round(period_total / period_count, 2) if period_count else 0,
        "daily_average": round(period_total / days, 2),
        "category_totals": [
            {"category": row["category"], "total": rounded(row["total"])}
            for row in categories
        ],
        "top_expenses": [dict(row) for row in top_expenses],
    })


# ---------------------------------------------------------------------------
# Budgets API
# ---------------------------------------------------------------------------

@app.route("/api/budgets", methods=["GET"])
def get_budgets():
    """Monthly limits with this month's spending against each one."""
    today = date.today()
    start = month_start(today).isoformat()
    end = shift_month(today, 1).isoformat()

    with get_connection() as connection:
        limits = connection.execute(
            "SELECT category, monthly_limit FROM budgets ORDER BY category"
        ).fetchall()
        spent_rows = connection.execute(
            """
            SELECT category, SUM(amount) AS total FROM expenses
            WHERE expense_date >= ? AND expense_date < ?
            GROUP BY category
            """,
            (start, end),
        ).fetchall()

    spent = {row["category"]: rounded(row["total"]) for row in spent_rows}

    budgets = []
    for row in limits:
        limit = rounded(row["monthly_limit"])
        used = spent.get(row["category"], 0)
        percent = round(used / limit * 100) if limit else 0
        if used > limit:
            status = "over"
        elif percent >= 80:
            status = "near"
        else:
            status = "ok"
        budgets.append({
            "category": row["category"],
            "monthly_limit": limit,
            "spent": used,
            "remaining": round(limit - used, 2),
            "percent": percent,
            "status": status,
        })

    return jsonify({"budgets": budgets, "month_spending": spent})


@app.route("/api/budgets/<category>", methods=["PUT"])
def set_budget(category):
    category = clean_category(category)
    if category is None:
        return api_error("Enter a valid category.")

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return api_error("Request must contain JSON data.", 415)

    try:
        limit = parse_amount(data.get("monthly_limit"))
    except ValueError:
        return api_error(
            "Budget must be positive and have at most two decimal places."
        )

    with get_connection() as connection:
        connection.execute(
            """
            INSERT INTO budgets (category, monthly_limit)
            VALUES (?, ?)
            ON CONFLICT(category) DO UPDATE SET
                monthly_limit = excluded.monthly_limit,
                updated_at = CURRENT_TIMESTAMP
            """,
            (category, str(limit)),
        )

    return jsonify({"category": category, "monthly_limit": float(limit)}), 200


@app.route("/api/budgets/<category>", methods=["DELETE"])
def delete_budget(category):
    with get_connection() as connection:
        cursor = connection.execute(
            "DELETE FROM budgets WHERE category = ?", (category,)
        )
        if cursor.rowcount == 0:
            return api_error("Budget not found.", 404)

    return jsonify({"message": "Budget removed.", "category": category}), 200


if __name__ == "__main__":
    app.run(debug=True)
