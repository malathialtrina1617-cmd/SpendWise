"use strict";

(function () {
  const { $, el, money, requestJSON, toast, expenseRow } = window.SW;

  const PAGE_SIZE = 10;
  let expenses = [];
  let page = 1;
  let searchTimer = null;

  const fields = {
    q: $("filter-q"),
    category: $("filter-category"),
    start: $("filter-start"),
    end: $("filter-end"),
    sort: $("filter-sort")
  };

  function hasFilters() {
    return Boolean(
      fields.q.value.trim() || fields.category.value ||
      fields.start.value || fields.end.value
    );
  }

  function queryString() {
    const params = new URLSearchParams();
    if (fields.q.value.trim()) params.set("q", fields.q.value.trim());
    if (fields.category.value) params.set("category", fields.category.value);
    if (fields.start.value) params.set("start", fields.start.value);
    if (fields.end.value) params.set("end", fields.end.value);

    const [sort, order] = fields.sort.value.split("-");
    params.set("sort", sort);
    params.set("order", order);
    return params.toString();
  }

  function renderEmpty(body) {
    const row = el("tr");
    const cell = el("td", "empty-cell");
    cell.colSpan = 5;

    if (hasFilters()) {
      cell.textContent = "No expenses match these filters. Try a different search or clear the filters.";
    } else {
      cell.textContent = "No expenses yet. Add your first one to get started.";
      const add = el("button", "btn btn-primary", "Add expense");
      add.type = "button";
      add.setAttribute("data-open-expense", "");
      cell.append(el("br"), add);
    }

    row.appendChild(cell);
    body.appendChild(row);
  }

  function render() {
    const total = expenses.length;
    const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);
    page = Math.min(page, pages);

    const sum = expenses.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
    const noun = total === 1 ? "expense" : "expenses";
    $("results-summary").textContent = total
      ? `${total} ${noun} totaling ${money(sum)}${hasFilters() ? " that match your filters" : ""}`
      : "0 expenses";

    $("export-link").href = `/api/expenses/export.csv?${queryString()}`;
    $("filters-clear").disabled = !hasFilters();

    const body = $("expense-list");
    body.replaceChildren();

    if (!total) {
      renderEmpty(body);
    } else {
      const first = (page - 1) * PAGE_SIZE;
      expenses.slice(first, first + PAGE_SIZE).forEach((expense) => {
        body.appendChild(expenseRow(expense));
      });
    }

    const pager = $("pager");
    pager.hidden = total <= PAGE_SIZE;
    if (total > PAGE_SIZE) {
      const first = (page - 1) * PAGE_SIZE + 1;
      const last = Math.min(page * PAGE_SIZE, total);
      $("pager-status").textContent = `Showing ${first}–${last} of ${total}`;
      $("pager-prev").disabled = page === 1;
      $("pager-next").disabled = page === pages;
    }
  }

  async function load() {
    try {
      expenses = await requestJSON(`/api/expenses?${queryString()}`);
      render();
    } catch (error) {
      toast(error.message, "error");
      console.error("Loading expenses failed:", error);
    }
  }

  function applyFilters() {
    page = 1;
    load();
  }

  fields.q.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applyFilters, 250);
  });

  [fields.category, fields.start, fields.end, fields.sort].forEach((field) => {
    field.addEventListener("change", applyFilters);
  });

  $("filters").addEventListener("submit", (event) => event.preventDefault());

  $("filters-clear").addEventListener("click", () => {
    fields.q.value = "";
    fields.category.value = "";
    fields.start.value = "";
    fields.end.value = "";
    applyFilters();
  });

  $("pager-prev").addEventListener("click", () => {
    page -= 1;
    render();
  });

  $("pager-next").addEventListener("click", () => {
    page += 1;
    render();
  });

  // Keep the current page after an edit or delete.
  document.addEventListener("sw:expenses-changed", load);

  load();
})();
