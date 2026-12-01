"use strict";

/*
 * SpendWise shared code. Loaded on every screen and exposed as window.SW.
 * It owns the pieces that must look and behave the same everywhere:
 * formatting, API requests, the add/edit dialog, delete confirmation,
 * toasts, and the category chart / legend / budget meter components.
 */
(function () {
  const config = window.SPENDWISE || { categories: [] };
  const $ = (id) => document.getElementById(id);

  /* ---------- Formatting ---------- */

  const currency = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR"
  });

  const CATEGORY_COLORS = {
    Food: "#d9822b",
    Transport: "#2f6fa8",
    Shopping: "#b24a7a",
    Bills: "#5c5aa6",
    Entertainment: "#c4492f",
    Health: "#6e9a2f",
    Other: "#7a857f"
  };
  const FALLBACK_COLORS = ["#2e8b8b", "#8c6a3f", "#9a4f96", "#4f7f52"];

  function colorFor(category) {
    if (CATEGORY_COLORS[category]) return CATEGORY_COLORS[category];
    let hash = 0;
    for (const char of String(category)) {
      hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    }
    return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
  }

  function money(value) {
    return currency.format(Number(value) || 0);
  }

  function localDate() {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${now.getFullYear()}-${month}-${day}`;
  }

  // Parse YYYY-MM-DD as a local date (avoids timezone shifts).
  function parseDate(iso) {
    const [year, month, day] = String(iso).split("-").map(Number);
    return new Date(year, month - 1, day);
  }

  function formatDate(iso) {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric", month: "short", year: "numeric"
    }).format(parseDate(iso));
  }

  // Whole-number percentage; tiny shares read "<1%" instead of "0%".
  function formatPercent(value) {
    if (value > 0 && value < 1) return "<1%";
    return `${Math.round(value)}%`;
  }

  function formatMonth(key, style = "long") {
    const [year, month] = key.split("-").map(Number);
    const date = new Date(year, month - 1, 1);
    if (style === "short") {
      return new Intl.DateTimeFormat("en-GB", { month: "short" }).format(date);
    }
    if (style === "name") {
      return new Intl.DateTimeFormat("en-GB", { month: "long" }).format(date);
    }
    return new Intl.DateTimeFormat("en-GB", {
      month: "long", year: "numeric"
    }).format(date);
  }

  /* ---------- DOM + network ---------- */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  async function requestJSON(url, options = {}) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || "The request failed.");
    }
    return data;
  }

  function jsonRequest(method, body) {
    return {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    };
  }

  function toast(text, kind = "success") {
    const node = el("div", kind === "error" ? "toast toast-error" : "toast", text);
    $("toasts").appendChild(node);
    setTimeout(() => node.remove(), 4000);
  }

  function notifyChanged() {
    document.dispatchEvent(new CustomEvent("sw:expenses-changed"));
  }

  function categoryTag(category) {
    const tag = el("span", "cat");
    const dot = el("span", "dot");
    dot.style.setProperty("--cat", colorFor(category));
    tag.append(dot, el("span", "", category));
    return tag;
  }

  function bindSegmented(group, onChange) {
    group.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-value]");
      if (!button || !group.contains(button)) return;
      group.querySelectorAll("button").forEach((item) => {
        item.setAttribute("aria-pressed", String(item === button));
      });
      onChange(button.dataset.value);
    });
  }

  /* ---------- Confirmation dialog ---------- */

  function confirmDialog({ title, message, confirmLabel = "Confirm" }) {
    return new Promise((resolve) => {
      const dialog = $("confirm-dialog");
      $("confirm-title").textContent = title;
      $("confirm-message").textContent = message;
      $("confirm-ok").textContent = confirmLabel;
      dialog.returnValue = "";

      const onClose = () => {
        dialog.removeEventListener("close", onClose);
        resolve(dialog.returnValue === "confirm");
      };
      dialog.addEventListener("close", onClose);
      dialog.showModal();
    });
  }

  $("confirm-dialog").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) event.currentTarget.close();
  });

  /* ---------- Add / edit expense dialog ---------- */

  const expenseDialog = $("expense-dialog");
  const expenseForm = $("expense-form");
  let editingId = null;

  function fillCategoryOptions(selected) {
    const select = $("category");
    select.replaceChildren();

    const names = [...config.categories];
    // Keep older records editable even if their category is not in the list.
    if (selected && !names.includes(selected)) names.push(selected);

    const placeholder = el("option", "", "Choose a category");
    placeholder.value = "";
    select.appendChild(placeholder);

    names.forEach((name) => {
      const option = el("option", "", name);
      option.value = name;
      select.appendChild(option);
    });
    select.value = selected || "";
  }

  function openExpenseDialog(expense = null) {
    editingId = expense ? expense.id : null;

    $("expense-dialog-title").textContent = expense ? "Edit expense" : "Add an expense";
    $("expense-submit").textContent = expense ? "Save changes" : "Add expense";
    $("expense-error").textContent = "";

    expenseForm.reset();
    fillCategoryOptions(expense ? expense.category : "");
    $("amount").value = expense ? expense.amount : "";
    $("description").value = expense ? expense.description || "" : "";
    $("expense-date").value = expense ? expense.expense_date : localDate();

    expenseDialog.showModal();
    $("amount").focus();
  }

  expenseForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!expenseForm.reportValidity()) return;

    const data = new FormData(expenseForm);
    const payload = {
      amount: data.get("amount"),
      category: data.get("category"),
      description: String(data.get("description") || "").trim(),
      expense_date: data.get("expense_date")
    };

    const wasEditing = editingId !== null;
    const url = wasEditing ? `/api/expenses/${editingId}` : "/api/expenses";
    const submit = $("expense-submit");
    submit.disabled = true;

    try {
      await requestJSON(url, jsonRequest(wasEditing ? "PUT" : "POST", payload));
      expenseDialog.close();
      toast(wasEditing ? "Expense updated" : "Expense added");
      notifyChanged();
    } catch (error) {
      $("expense-error").textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  $("expense-cancel").addEventListener("click", () => expenseDialog.close());
  $("expense-close").addEventListener("click", () => expenseDialog.close());
  expenseDialog.addEventListener("click", (event) => {
    if (event.target === expenseDialog) expenseDialog.close();
  });

  // Any element with data-open-expense opens the dialog (works for new nodes too).
  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-open-expense]")) openExpenseDialog();
  });

  // Press N anywhere (outside form fields) to add an expense.
  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "n") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest("input, select, textarea, dialog, [contenteditable]")) return;
    event.preventDefault();
    openExpenseDialog();
  });

  async function deleteExpense(expense) {
    const name = expense.description || expense.category;
    const confirmed = await confirmDialog({
      title: "Delete this expense?",
      message: `${name} (${money(expense.amount)} on ${formatDate(expense.expense_date)}) will be removed. This can't be undone.`,
      confirmLabel: "Delete expense"
    });
    if (!confirmed) return;

    try {
      await requestJSON(`/api/expenses/${expense.id}`, { method: "DELETE" });
      toast("Expense deleted");
      notifyChanged();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  /* ---------- Expense table row (used on Dashboard + Expenses + Insights) ---------- */

  function expenseRow(expense, withActions = true) {
    const row = el("tr");
    const name = expense.description || expense.category;

    const nameCell = el("td");
    nameCell.appendChild(el("span", "expense-name", name));

    const categoryCell = el("td");
    categoryCell.appendChild(categoryTag(expense.category));

    const dateCell = el("td", "nowrap", formatDate(expense.expense_date));
    const amountCell = el("td", "num", money(expense.amount));

    row.append(nameCell, categoryCell, dateCell, amountCell);

    if (withActions) {
      const actions = el("td");
      const group = el("div", "row-actions");

      const edit = el("button", "btn btn-quiet", "Edit");
      edit.type = "button";
      edit.setAttribute("aria-label", `Edit ${name}`);
      edit.addEventListener("click", () => openExpenseDialog(expense));

      const remove = el("button", "btn btn-quiet is-danger", "Delete");
      remove.type = "button";
      remove.setAttribute("aria-label", `Delete ${name}`);
      remove.addEventListener("click", () => deleteExpense(expense));

      group.append(edit, remove);
      actions.appendChild(group);
      row.appendChild(actions);
    }

    return row;
  }

  /* ---------- Category chart, legend and budget meter ---------- */

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (typeof Chart !== "undefined") {
    Chart.defaults.font.family = '"Hanken Grotesk", system-ui, sans-serif';
    Chart.defaults.color = "#5c6c63";
  }

  function renderDoughnut(canvas, categories) {
    if (!canvas || typeof Chart === "undefined") return;

    const existing = Chart.getChart(canvas);
    if (existing) existing.destroy();
    if (!categories.length) return;

    new Chart(canvas, {
      type: "doughnut",
      data: {
        labels: categories.map((item) => item.category),
        datasets: [{
          data: categories.map((item) => Number(item.total) || 0),
          backgroundColor: categories.map((item) => colorFor(item.category)),
          borderColor: "#fafbf8",
          borderWidth: 3,
          hoverOffset: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        cutout: "68%",
        animation: reducedMotion ? false : { duration: 500 },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: { label: (context) => `${context.label}: ${money(context.raw)}` }
          }
        }
      }
    });
  }

  function renderLegend(container, categories, total) {
    container.replaceChildren();

    if (!categories.length) {
      container.appendChild(
        el("p", "chart-empty", "No spending in this period. Add an expense to see the breakdown.")
      );
      return;
    }

    categories.forEach((item) => {
      const amount = Number(item.total) || 0;
      const percentage = total > 0 ? (amount / total) * 100 : 0;

      const row = el("div", "legend-row");
      row.append(
        categoryTag(item.category),
        el("span", "legend-pct", formatPercent(percentage)),
        el("strong", "legend-amount", money(amount))
      );

      const track = el("div", "bar-track");
      const fill = el("div", "bar-fill");
      fill.style.width = `${percentage}%`;
      fill.style.backgroundColor = colorFor(item.category);
      track.appendChild(fill);

      row.appendChild(track);
      container.appendChild(row);
    });
  }

  function budgetMeter(budget) {
    const wrap = el("div", "meter");

    const top = el("div", "meter-top");
    top.append(
      categoryTag(budget.category),
      el("span", "meter-figures", `${money(budget.spent)} of ${money(budget.monthly_limit)}`)
    );

    const percent = Math.min(budget.percent, 100);
    const track = el("div", "bar-track");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", `${budget.category} budget used`);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    track.setAttribute("aria-valuenow", String(percent));

    const fill = el("div", `bar-fill is-${budget.status}`);
    fill.style.width = `${percent}%`;
    track.appendChild(fill);

    const status = el(
      "p",
      `meter-status is-${budget.status}`,
      budget.status === "over"
        ? `Over by ${money(-budget.remaining)}`
        : `${money(budget.remaining)} left`
    );

    wrap.append(top, track, status);
    return wrap;
  }

  window.SW = {
    $, el, money, colorFor, localDate, formatDate, formatMonth, formatPercent,
    requestJSON, jsonRequest, toast, categoryTag, bindSegmented,
    confirmDialog, openExpenseDialog, deleteExpense, expenseRow,
    renderDoughnut, renderLegend, budgetMeter
  };
})();
