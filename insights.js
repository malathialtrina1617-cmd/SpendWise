"use strict";

(function () {
  const {
    $, el, money, formatDate, formatMonth, requestJSON, toast, categoryTag,
    bindSegmented, renderDoughnut, renderLegend
  } = window.SW;

  const PERIOD_LABELS = {
    all: "all time",
    month: "this month",
    last30: "the last 30 days",
    year: "this year"
  };
  const ACCENT = "#17695a";
  const MUTED_BAR = "#b4c7bd";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const compact = new Intl.NumberFormat("sv-SE", { notation: "compact" });

  let period = "month";

  function renderStats(summary) {
    $("stat-total").textContent = money(summary.period_total);
    $("stat-total-note").textContent = `In ${PERIOD_LABELS[period]}`;
    $("stat-count").textContent = String(summary.period_count);
    $("stat-average").textContent = money(summary.period_average);
    $("stat-daily").textContent = money(summary.daily_average);
  }

  function renderTrend(trend) {
    const canvas = $("trend-chart");
    const existing = Chart.getChart(canvas);
    if (existing) existing.destroy();

    new Chart(canvas, {
      type: "bar",
      data: {
        labels: trend.map((item) => formatMonth(item.month, "short")),
        datasets: [{
          data: trend.map((item) => item.total),
          backgroundColor: trend.map((_, index) => index === trend.length - 1 ? ACCENT : MUTED_BAR),
          borderRadius: 4,
          maxBarThickness: 56
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: reducedMotion ? false : { duration: 500 },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: (items) => formatMonth(trend[items[0].dataIndex].month),
              label: (context) => money(context.raw)
            }
          }
        },
        scales: {
          x: { grid: { display: false } },
          y: {
            beginAtZero: true,
            grid: { color: "#e3e8e1" },
            ticks: { callback: (value) => compact.format(value) }
          }
        }
      }
    });

    // Text alternative for the chart.
    const highest = trend.reduce((best, item) => item.total > best.total ? item : best, trend[0]);
    $("trend-summary").textContent = highest.total > 0
      ? `Highest month: ${formatMonth(highest.month)} at ${money(highest.total)}. The darker bar is the current month.`
      : "No spending recorded in the last six months.";
  }

  function renderCategories(summary) {
    $("category-sub").textContent = `Spending in ${PERIOD_LABELS[period]}`;
    $("chart-total").textContent = money(summary.period_total);
    renderLegend($("category-chart-legend"), summary.category_totals, summary.period_total);
    renderDoughnut($("spending-chart"), summary.category_totals);
  }

  function renderLargest(summary) {
    $("largest-sub").textContent = `The five biggest in ${PERIOD_LABELS[period]}`;

    const body = $("largest-list");
    body.replaceChildren();

    if (!summary.top_expenses.length) {
      const row = el("tr");
      const cell = el("td", "empty-cell", "No expenses in this period.");
      cell.colSpan = 3;
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }

    summary.top_expenses.forEach((expense) => {
      const row = el("tr");

      const nameCell = el("td");
      nameCell.append(
        el("span", "expense-name", expense.description || expense.category),
        el("br"),
        categoryTag(expense.category)
      );

      row.append(
        nameCell,
        el("td", "nowrap", formatDate(expense.expense_date)),
        el("td", "num", money(expense.amount))
      );
      body.appendChild(row);
    });
  }

  async function load() {
    try {
      const summary = await requestJSON(`/api/summary?period=${period}`);
      renderStats(summary);
      renderTrend(summary.monthly_trend);
      renderCategories(summary);
      renderLargest(summary);
    } catch (error) {
      toast(error.message, "error");
      console.error("Loading insights failed:", error);
    }
  }

  $("page-sub").textContent = "See how your spending changes over time";

  bindSegmented($("period-control"), (value) => {
    period = value;
    load();
  });

  document.addEventListener("sw:expenses-changed", load);

  load();
})();
