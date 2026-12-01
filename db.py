import sqlite3
from pathlib import Path

# Store the database file in the project folder.
DATABASE = Path(__file__).resolve().parent / "spendwise.db"


def get_connection():
    """Open a connection to the SQLite database."""
    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row
    return connection


def init_db():
    """Create the tables if they do not already exist.

    Existing databases keep working: both statements are additive.
    """
    with get_connection() as connection:
        connection.execute("""
            CREATE TABLE IF NOT EXISTS expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                amount DECIMAL(10, 2) NOT NULL,
                category TEXT NOT NULL,
                description TEXT,
                expense_date TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Speeds up date filters, monthly totals and the trend chart.
        connection.execute("""
            CREATE INDEX IF NOT EXISTS idx_expenses_date
            ON expenses (expense_date)
        """)

        # One monthly spending limit per category.
        connection.execute("""
            CREATE TABLE IF NOT EXISTS budgets (
                category TEXT PRIMARY KEY,
                monthly_limit DECIMAL(10, 2) NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)


if __name__ == "__main__":
    init_db()
    print(f"Database initialized at: {DATABASE}")
