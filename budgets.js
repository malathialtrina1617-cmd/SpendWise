"use strict";

(function () {
  const {
    $, el, money, formatMonth, requestJSON, jsonRequest, toast, categoryTag, budgetMeter
  } = window.SW;

  const list = $("budget-list");
  let data = { budgets: [], month_spending: {} };
  let focusCategory = null;

  function categoryNames() {
    const names = [...window.SPENDWISE.categories];
    data.budgets.forEach((budget) => {
      if (!names.includes(budget.category)) names.push(budget.category);
    });
    return names;
  }

  function renderTotals() {
    const limit = data.budgets.reduce((sum, item) => sum + item.monthly_limit, 0);
    const spent = data.budgets.reduce((sum, item) => sum + item.spent, 0);
    const remaining = limit - spent;
    const count = data.budgets.length;

    $("budget-total").textContent = money(limit);
    $("budget-total-note").textContent = count
      ? `Across ${count} ${count === 1 ? "category" : "categories"}`
      : "Add a limit below to start";

    $("budget-spent").textContent = money(spent);

    const over = remaining < 0;
    $("budget-left-label").textContent = over ? "Over budget by" : "Left to spend";
    $("budget-left").textContent = money(Math.abs(remaining));
    $("budget-left-note").textContent = !count
      ? ""
      : over ? "Across your budgeted categories" : "Until the end of the month";
  }

  function buildRow(category, index) {
    const budget = data.budgets.find((item) => item.category === category);
    const spent = data.month_spending[category] || 0;

    const item = el("li", "budget-row");

    if (budget) {
      item.appendChild(budgetMeter(budget));
    } else {
      const top = el("div", "meter-top");
      top.append(
        categoryTag(category),
        el("span", "meter-figures", `${money(spent)} spent, no limit set`)
      );
      item.appendChild(top);
    }

    const form = el("form", "budget-form");

    const label = el("label", "visually-hidden", `Monthly limit for ${category} (₹)`);
    label.htmlFor = `limit-${index}`;

    const input = el("input");
    input.id = `limit-${index}`;
    input.type = "number";
    input.min = "0.01";
    input.max = "99999999.99";
    input.step = "0.01";
    input.required = true;
    input.inputMode = "decimal";
    input.placeholder = "Limit (₹)";
    input.dataset.category = category;
    if (budget) input.value = budget.monthly_limit;

    const save = el("button", "btn btn-secondary", budget ? "Update limit" : "Set limit");
    save.type = "submit";

    form.append(label, input, save);

    if (budget) {
      const remove = el("button", "btn btn-quiet is-danger", "Remove limit");
      remove.type = "button";
      remove.setAttribute("aria-label", `Remove the ${category} limit`);
      remove.addEventListener("click", () => removeBudget(category));
      form.appendChild(remove);
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (form.reportValidity()) saveBudget(category, input.value);
    });

    item.appendChild(form);
    return item;
  }

  function render() {
    list.replaceChildren();
    categoryNames().forEach((category, index) => list.appendChild(buildRow(category, index)));
    renderTotals();

    if (focusCategory) {
      const input = list.querySelector(`input[data-category="${CSS.escape(focusCategory)}"]`);
      if (input) input.focus();
      focusCategory = null;
    }
  }

  async function load() {
    try {
      data = await requestJSON("/api/budgets");
      render();
    } catch (error) {
      toast(error.message, "error");
      console.error("Loading budgets failed:", error);
    }
  }

  async function saveBudget(category, value) {
    try {
      await requestJSON(
        `/api/budgets/${encodeURIComponent(category)}`,
        jsonRequest("PUT", { monthly_limit: value })
      );
      toast(`${category} limit saved`);
      focusCategory = category;
      await load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  async function removeBudget(category) {
    try {
      await requestJSON(`/api/budgets/${encodeURIComponent(category)}`, { method: "DELETE" });
      toast(`${category} limit removed`);
      focusCategory = category;
      await load();
    } catch (error) {
      toast(error.message, "error");
    }
  }

  const now = new Date();
  $("budget-month").textContent = formatMonth(
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  );

  // Spending changes when an expense is added, edited or deleted.
  document.addEventListener("sw:expenses-changed", load);

  load();
})();
