"use strict";

(function () {
  const {
    $, el, money, colorFor, formatMonth, formatPercent, requestJSON, toast, bindSegmented,
    expenseRow, renderDoughnut, renderLegend, budgetMeter
  } = window.SW;

  const RECENT_COUNT = 6;
  let period = "all";

  /* ---------- Headline figures ---------- */

  function renderLedger(summary) {
    $("monthly-label").textContent = `Spent in ${formatMonth(summary.month)}`;
    $("monthly-spending").textContent = money(summary.monthly_spending);
    $("total-spending").textContent = money(summary.total_spending);
    $("expense-count").textContent = String(summary.expense_count);

    // Change against last month, in words as well as colour.
    const note = $("monthly-change");
    const previousName = formatMonth(summary.previous_month, "name");
    note.className = "ledger-note";

    if (summary.month_change_pct === null) {
      note.textContent = `Nothing recorded in ${previousName} to compare with`;
    } else if (summary.month_change_pct === 0) {
      note.textContent = `Same as ${previousName}`;
    } else if (summary.month_change_pct > 0) {
      note.textContent = `Up ${summary.month_change_pct}% from ${previousName}`;
      note.classList.add("is-up");
    } else {
      note.textContent = `Down ${Math.abs(summary.month_change_pct)}% from ${previousName}`;
      note.classList.add("is-down");
    }

    // Top category is measured against this month's spending.
    const top = summary.month_category_totals[0];
    if (top && summary.monthly_spending > 0) {
      const share = Math.round((top.total / summary.monthly_spending) * 100);
      $("top-category").textContent = top.category;
      $("top-category-note").textContent = `${money(top.total)}, ${share}% of this month`;
    } else {
      $("top-category").textContent = "—";
      $("top-category-note").textContent = "No spending this month";
    }
  }

  function renderMonthBar(categories) {
    const bar = $("month-bar");
    const key = $("month-bar-key");
    bar.replaceChildren();
    key.replaceChildren();

    const total = categories.reduce((sum, item) => sum + item.total, 0);

    if (!total) {
      bar.appendChild(el("div", "monthbar-empty"));
      bar.setAttribute("aria-label", "No spending recorded this month");
      key.appendChild(el("li", "", "Nothing spent this month yet."));
      return;
    }

    const parts = [];
    categories.forEach((item) => {
      const percent = formatPercent((item.total / total) * 100);
      parts.push(`${item.category} ${percent}`);

      const segment = el("div", "monthbar-seg");
      segment.style.flexGrow = item.total;
      segment.style.backgroundColor = colorFor(item.category);
      segment.title = `${item.category}: ${money(item.total)}`;
      bar.appendChild(segment);

      const entry = el("li");
      const dot = el("span", "dot");
      dot.style.setProperty("--cat", colorFor(item.category));
      entry.append(dot, document.createTextNode(`${item.category} ${percent}`));
      key.appendChild(entry);
    });

    bar.setAttribute("aria-label", `This month by category: ${parts.join(", ")}`);
  }

  /* ---------- Category breakdown ---------- */

  function renderBreakdown(summary) {
    $("chart-total").textContent = money(summary.period_total);
    renderLegend($("category-chart-legend"), summary.category_totals, summary.period_total);
    renderDoughnut($("spending-chart"), summary.category_totals);
  }

  /* ---------- Budget watch ---------- */

  function renderBudgetWatch(data) {
    const container = $("budget-watch");
    container.replaceChildren();

    if (!data.budgets.length) {
      container.appendChild(el("p", "empty-text", "No budgets yet. Set a monthly limit to see progress here."));
      return;
    }

    [...data.budgets]
      .sort((a, b) => b.percent - a.percent)
      .slice(0, 4)
      .forEach((budget) => container.appendChild(budgetMeter(budget)));
  }

  /* ---------- Recent expenses ---------- */

  function renderRecent(expenses) {
    const body = $("expense-list");
    body.replaceChildren();

    if (!expenses.length) {
      const row = el("tr");
      const cell = el("td", "empty-cell", "No expenses yet. Add your first one to get started.");
      cell.colSpan = 5;

      const add = el("button", "btn btn-primary", "Add expense");
      add.type = "button";
      add.setAttribute("data-open-expense", "");
      cell.append(el("br"), add);

      row.appendChild(cell);
      body.appendChild(row);
      return;
    }

    expenses.slice(0, RECENT_COUNT).forEach((expense) => body.appendChild(expenseRow(expense)));
  }

  /* ---------- Loading ---------- */

  async function refresh() {
    const button = $("refresh-button");
    button.disabled = true;

    try {
      const [expenses, summary, budgets] = await Promise.all([
        requestJSON("/api/expenses"),
        requestJSON(`/api/summary?period=${period}`),
        requestJSON("/api/budgets")
      ]);

      renderLedger(summary);
      renderMonthBar(summary.month_category_totals);
      renderBreakdown(summary);
      renderBudgetWatch(budgets);
      renderRecent(expenses);
    } catch (error) {
      toast(error.message, "error");
      console.error("Dashboard refresh failed:", error);
    } finally {
      button.disabled = false;
    }
  }

  $("page-sub").textContent = new Intl.DateTimeFormat("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric"
  }).format(new Date());

  bindSegmented($("period-control"), (value) => {
    period = value;
    refresh();
  });

  $("refresh-button").addEventListener("click", refresh);
  document.addEventListener("sw:expenses-changed", refresh);

  refresh();
})();
