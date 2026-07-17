import readXlsxFile from 'read-excel-file/browser';
import './styles.css';

const STORAGE_KEY = 'bzcostes.state.v1';

const DEFAULT_CATEGORIES = [
  { name: 'Supermercado', color: '#2a9d8f', keywords: ['mercadona', 'carrefour', 'lidl', 'aldi', 'super', 'hiper'] },
  { name: 'Restaurantes', color: '#e76f51', keywords: ['restaurant', 'restaurante', 'bar ', 'cafe', 'cafeteria', 'glovo', 'uber eats'] },
  { name: 'Transporte', color: '#457b9d', keywords: ['renfe', 'metro', 'taxi', 'cabify', 'uber', 'gasolinera', 'repsol', 'cepsa'] },
  { name: 'Vivienda', color: '#8d6e63', keywords: ['alquiler', 'hipoteca', 'comunidad', 'luz', 'agua', 'gas', 'iberdrola', 'endesa'] },
  { name: 'Suscripciones', color: '#6d5dfc', keywords: ['netflix', 'spotify', 'prime', 'apple', 'google', 'hbo', 'disney'] },
  { name: 'Salud', color: '#d45087', keywords: ['farmacia', 'clinica', 'dentista', 'seguro salud'] },
  { name: 'Ingresos', color: '#4caf50', keywords: ['nomina', 'salario', 'transferencia recibida'] },
  { name: 'Otros', color: '#7c8794', keywords: [] }
];

const state = loadState();
const app = document.querySelector('#app');

function loadState() {
  const fallback = {
    transactions: [],
    categories: DEFAULT_CATEGORIES,
    activeTab: 'dashboard',
    filters: { query: '', category: 'Todas', month: 'all', dashboardMonth: 'all' },
    importPreview: null
  };

  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return stored
      ? {
          ...fallback,
          ...stored,
          filters: { ...fallback.filters, ...(stored.filters || {}) },
          importPreview: null
        }
      : fallback;
  } catch {
    return fallback;
  }
}

function saveState() {
  const { importPreview, activeTab, ...persisted } = state;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
}

function money(value) {
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(value || 0);
}

function formatDate(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: '2-digit' }).format(new Date(date));
}

function formatMonth(month) {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' }).format(new Date(year, monthNumber - 1, 1));
}

function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim();
}

function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const text = String(value ?? '').trim();
  if (!text) return 0;

  const cleaned = text
    .replace(/\s/g, '')
    .replace(/[€$]/g, '')
    .replace(/[^\d,.-]/g, '');

  if (!cleaned) return 0;
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  const decimalSeparator = lastComma > lastDot ? ',' : '.';
  const normalized = cleaned
    .replace(new RegExp(`\\${decimalSeparator === ',' ? '.' : ','}`, 'g'), '')
    .replace(decimalSeparator, '.');

  const result = Number(normalized);
  return Number.isFinite(result) ? result : 0;
}

function parseDate(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    const excelEpoch = Date.UTC(1899, 11, 30);
    return new Date(excelEpoch + value * 86400000).toISOString().slice(0, 10);
  }

  const text = String(value ?? '').trim();
  if (!text) return new Date().toISOString().slice(0, 10);
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const european = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (european) {
    const year = european[3].length === 2 ? `20${european[3]}` : european[3];
    return `${year}-${european[2].padStart(2, '0')}-${european[1].padStart(2, '0')}`;
  }

  const timestamp = Date.parse(text);
  return Number.isNaN(timestamp) ? new Date().toISOString().slice(0, 10) : new Date(timestamp).toISOString().slice(0, 10);
}

function guessColumn(headers, candidates) {
  const normalizedHeaders = headers.map((header) => normalize(header));
  const index = normalizedHeaders.findIndex((header) => candidates.some((candidate) => header.includes(candidate)));
  return index >= 0 ? headers[index] : '';
}

function getRowValue(row, headers, candidates) {
  const column = guessColumn(headers, candidates);
  return column ? row[column] : '';
}

function categorize(description, amount) {
  if (amount > 0) return 'Ingresos';
  const haystack = normalize(description);
  const match = state.categories.find((category) =>
    category.keywords.some((keyword) => haystack.includes(normalize(keyword)))
  );
  return match?.name || 'Otros';
}

function mapRows(rows) {
  if (!rows.length) return [];

  const headers = Object.keys(rows[0]);
  const dateColumn = guessColumn(headers, ['fecha', 'date', 'operacion']) || guessColumn(headers, ['valor']);
  const descriptionColumn = guessColumn(headers, ['descripcion', 'concepto', 'movimiento', 'detalle', 'comercio', 'beneficiario']);
  const movementColumn = guessColumn(headers, ['movimiento', 'tipo']);
  const notesColumn = guessColumn(headers, ['observaciones', 'notas', 'referencia']);
  const amountColumn = guessColumn(headers, ['importe', 'amount', 'cantidad', 'total']);
  const debitColumn = guessColumn(headers, ['cargo', 'debe', 'debito', 'debit']);
  const creditColumn = guessColumn(headers, ['abono', 'haber', 'credito', 'credit']);
  const accountColumn = guessColumn(headers, ['cuenta', 'account', 'iban', 'tarjeta']);

  return rows
    .map((row, index) => {
      const debit = debitColumn ? Math.abs(parseNumber(row[debitColumn])) : 0;
      const credit = creditColumn ? Math.abs(parseNumber(row[creditColumn])) : 0;
      let amount = amountColumn ? parseNumber(row[amountColumn]) : credit - debit;
      if (!amountColumn && debit > 0) amount = -debit;
      if (!amountColumn && credit > 0) amount = credit;

      const concept = String(row[descriptionColumn] ?? row[headers.find((header) => row[header]) || ''] ?? '').trim();
      const movement = String(row[movementColumn] ?? '').trim();
      const notes = String(row[notesColumn] ?? '').trim();
      const description = buildDescription(concept, movement, notes);
      if (!description && !amount) return null;

      return {
        id: `${Date.now()}-${index}-${Math.random().toString(16).slice(2)}`,
        date: parseDate(row[dateColumn]),
        description: description || 'Movimiento sin concepto',
        amount,
        category: categorize(description, amount),
        account: String(row[accountColumn] ?? extractAccount(notes) ?? '').trim(),
        raw: row
      };
    })
    .filter(Boolean);
}

function buildDescription(concept, movement, notes) {
  const parts = [concept, movement]
    .map((part) => String(part || '').trim())
    .filter(Boolean);
  const visible = [...new Set(parts)].join(' · ');
  return visible || notes;
}

function extractAccount(notes) {
  const match = String(notes || '').match(/\b(\d{12,20})\b/);
  return match ? `Tarjeta ${match[1].slice(-4)}` : '';
}

async function readFile(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  if (extension === 'csv' || extension === 'tsv') {
    const text = await file.text();
    return rowsToObjects(parseDelimited(text, extension === 'tsv' ? '\t' : guessDelimiter(text)));
  }

  if (extension !== 'xlsx') {
    throw new Error('Formato no soportado. Usa .xlsx, .csv o .tsv.');
  }

  return rowsToObjects(extractSheetRows(await readXlsxFile(file)));
}

function extractSheetRows(result) {
  if (!Array.isArray(result)) return [];
  if (Array.isArray(result[0])) return result;

  const sheets = result.filter((sheet) => Array.isArray(sheet?.data));
  return sheets.find((sheet) => sheet.data.some(isLikelyHeaderRow))?.data || sheets[0]?.data || [];
}

function rowsToObjects(rows) {
  const cleanRows = rows.filter((row) => row.some((cell) => String(cell ?? '').trim()));
  const headerIndex = cleanRows.findIndex(isLikelyHeaderRow);
  const [headers, ...body] = cleanRows.slice(headerIndex >= 0 ? headerIndex : 0);
  if (!headers?.length) return [];

  const normalizedHeaders = makeUniqueHeaders(headers);
  return body
    .filter((row) => row.some((cell) => String(cell ?? '').trim()))
    .map((row) =>
      normalizedHeaders.reduce((record, header, index) => {
      record[header] = row[index] ?? '';
      return record;
      }, {})
    );
}

function isLikelyHeaderRow(row) {
  const labels = row.map((cell) => normalize(cell)).filter(Boolean);
  const hasAmount = labels.some((cell) => cell.includes('importe') || cell.includes('amount') || cell.includes('total'));
  const hasDescription = labels.some((cell) =>
    ['concepto', 'descripcion', 'movimiento', 'detalle', 'comercio', 'beneficiario'].some((candidate) => cell.includes(candidate))
  );
  const hasDate = labels.some((cell) => cell === 'fecha' || cell.includes('f valor') || cell.includes('date'));
  const signalCount = labels.filter((cell) =>
    ['fecha', 'concepto', 'movimiento', 'importe', 'divisa', 'disponible', 'observaciones'].some((candidate) => cell.includes(candidate))
  ).length;

  return (hasAmount && hasDescription && hasDate) || signalCount >= 3;
}

function makeUniqueHeaders(headers) {
  const counts = new Map();

  return headers.map((header, index) => {
    const base = String(header || `Columna ${index + 1}`).trim() || `Columna ${index + 1}`;
    const count = counts.get(base) || 0;
    counts.set(base, count + 1);
    return count ? `${base} ${count + 1}` : base;
  });
}

function guessDelimiter(text) {
  const firstLine = text.split(/\r?\n/).find(Boolean) || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semicolonCount = (firstLine.match(/;/g) || []).length;
  return semicolonCount > commaCount ? ';' : ',';
}

function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === '"' && next === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === delimiter && !inQuotes) {
      row.push(cell);
      cell = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  row.push(cell);
  rows.push(row);
  return rows;
}

function getFilteredTransactions() {
  const query = normalize(state.filters.query);
  return state.transactions
    .filter((transaction) => state.filters.category === 'Todas' || transaction.category === state.filters.category)
    .filter((transaction) => state.filters.month === 'all' || transaction.date.startsWith(state.filters.month))
    .filter((transaction) => !query || normalize(transaction.description).includes(query))
    .sort((a, b) => b.date.localeCompare(a.date));
}

function getDashboardTransactions() {
  return state.filters.dashboardMonth === 'all'
    ? state.transactions
    : state.transactions.filter((transaction) => transaction.date.startsWith(state.filters.dashboardMonth));
}

function getStats(transactions = state.transactions) {
  const expenses = transactions.filter((item) => item.amount < 0).reduce((sum, item) => sum + Math.abs(item.amount), 0);
  const income = transactions.filter((item) => item.amount > 0).reduce((sum, item) => sum + item.amount, 0);
  const balance = income - expenses;
  const byCategory = state.categories
    .map((category) => ({
      ...category,
      total: transactions
        .filter((item) => item.amount < 0 && item.category === category.name)
        .reduce((sum, item) => sum + Math.abs(item.amount), 0)
    }))
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total);

  return { expenses, income, balance, byCategory };
}

function groupByMonth(transactions) {
  const months = new Map();
  transactions.forEach((transaction) => {
    const key = transaction.date.slice(0, 7);
    const current = months.get(key) || { month: key, expenses: 0, income: 0 };
    if (transaction.amount < 0) current.expenses += Math.abs(transaction.amount);
    if (transaction.amount > 0) current.income += transaction.amount;
    months.set(key, current);
  });
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
}

function getAvailableMonths() {
  return [...new Set(state.transactions.map((transaction) => transaction.date.slice(0, 7)))]
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));
}

function categoryColor(name) {
  return state.categories.find((category) => category.name === name)?.color || '#7c8794';
}

function render() {
  const view = {
    dashboard: renderDashboard,
    import: renderImport,
    transactions: renderTransactions,
    categories: renderCategories
  }[state.activeTab];

  app.innerHTML = `
    <main class="shell">
      <header class="topbar">
        <div>
          <p class="eyebrow">Finanzas personales</p>
          <h1>bzCostes</h1>
        </div>
        <button class="icon-button" data-action="clear" title="Borrar datos" aria-label="Borrar datos">
          <span aria-hidden="true">↺</span>
        </button>
      </header>
      <section class="content">${view()}</section>
      <nav class="tabbar" aria-label="Navegación principal">
        ${tabButton('dashboard', 'Inicio', '⌂')}
        ${tabButton('import', 'Importar', '+')}
        ${tabButton('transactions', 'Gastos', '≡')}
        ${tabButton('categories', 'Reglas', '⌘')}
      </nav>
    </main>
  `;

  bindEvents();
}

function tabButton(id, label, icon) {
  return `
    <button class="tab ${state.activeTab === id ? 'is-active' : ''}" data-tab="${id}" aria-label="${label}">
      <span>${icon}</span>
      <small>${label}</small>
    </button>
  `;
}

function renderDashboard() {
  const dashboardTransactions = getDashboardTransactions();
  const stats = getStats(dashboardTransactions);
  const months = groupByMonth(state.transactions);
  const availableMonths = getAvailableMonths();
  const maxMonth = Math.max(...months.map((month) => Math.max(month.expenses, month.income)), 1);
  const maxCategory = Math.max(...stats.byCategory.map((category) => category.total), 1);
  const periodLabel = state.filters.dashboardMonth === 'all' ? 'Todo' : formatMonth(state.filters.dashboardMonth);

  return `
    <section class="period-filter" aria-label="Filtro de periodo">
      <button class="${state.filters.dashboardMonth === 'all' ? 'is-active' : ''}" data-dashboard-month="all">Todo</button>
      <select data-dashboard-month-select aria-label="Mes del dashboard">
        <option value="all" ${state.filters.dashboardMonth === 'all' ? 'selected' : ''}>Todo el periodo</option>
        ${availableMonths.map((month) => `<option value="${month}" ${state.filters.dashboardMonth === month ? 'selected' : ''}>${formatMonth(month)}</option>`).join('')}
      </select>
    </section>

    <div class="summary-grid">
      <article class="metric primary">
        <span>Balance</span>
        <strong>${money(stats.balance)}</strong>
      </article>
      <article class="metric">
        <span>Ingresos</span>
        <strong>${money(stats.income)}</strong>
      </article>
      <article class="metric">
        <span>Gastos</span>
        <strong>${money(stats.expenses)}</strong>
      </article>
    </div>

    <section class="panel">
      <div class="panel-title">
        <h2>Últimos 6 meses</h2>
        <span>${periodLabel} · ${dashboardTransactions.length} movimientos</span>
      </div>
      <div class="month-chart">
        ${months.length ? months.map((month) => `
          <button class="month ${state.filters.dashboardMonth === month.month ? 'is-active' : ''}" data-dashboard-month="${month.month}">
            <div class="bars">
              <i class="income-bar" style="height:${Math.max((month.income / maxMonth) * 100, month.income ? 5 : 0)}%"></i>
              <i class="expense-bar" style="height:${Math.max((month.expenses / maxMonth) * 100, month.expenses ? 5 : 0)}%"></i>
            </div>
            <small>${month.month.slice(5)}/${month.month.slice(2, 4)}</small>
          </button>
        `).join('') : emptyState('Importa un Excel para ver tu evolución mensual.')}
      </div>
    </section>

    <section class="panel">
      <div class="panel-title">
        <h2>Gasto por categoría</h2>
        <span>${periodLabel} · ${money(stats.expenses)}</span>
      </div>
      <div class="category-list">
        ${stats.byCategory.length ? stats.byCategory.map((category) => `
          <button class="category-row category-link" data-dashboard-category="${escapeHtml(category.name)}">
            <div class="category-label">
              <i style="background:${category.color}"></i>
              <span>${category.name}</span>
            </div>
            <strong>${money(category.total)}</strong>
            <div class="progress"><span style="width:${(category.total / maxCategory) * 100}%; background:${category.color}"></span></div>
          </button>
        `).join('') : emptyState('Todavía no hay gastos categorizados.')}
      </div>
    </section>
  `;
}

function renderImport() {
  const preview = state.importPreview;

  return `
    <section class="upload-zone">
      <input id="file-input" type="file" accept=".xlsx,.csv,.tsv" hidden />
      <button class="upload-button" data-action="pick-file">
        <span>+</span>
        Importar Excel o CSV
      </button>
      <p>Se leen ficheros del banco en este navegador. Los datos quedan guardados solo en este dispositivo.</p>
    </section>

    ${preview ? `
      <section class="panel">
        <div class="panel-title">
          <h2>Vista previa</h2>
          <span>${preview.length} movimientos</span>
        </div>
        <div class="preview-list">
          ${preview.slice(0, 5).map(transactionCard).join('')}
        </div>
        <div class="button-row">
          <button class="secondary-button" data-action="cancel-import">Cancelar</button>
          <button class="primary-button" data-action="confirm-import">Añadir movimientos</button>
        </div>
      </section>
    ` : ''}
  `;
}

function renderTransactions() {
  const transactions = getFilteredTransactions();
  const availableMonths = getAvailableMonths();

  return `
    <div class="filters">
      <input type="search" value="${escapeHtml(state.filters.query)}" placeholder="Buscar concepto" data-field="query" />
      <select data-field="category">
        <option ${state.filters.category === 'Todas' ? 'selected' : ''}>Todas</option>
        ${state.categories.map((category) => `<option ${state.filters.category === category.name ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}
      </select>
      <select data-field="month">
        <option value="all" ${state.filters.month === 'all' ? 'selected' : ''}>Todos</option>
        ${availableMonths.map((month) => `<option value="${month}" ${state.filters.month === month ? 'selected' : ''}>${formatMonth(month)}</option>`).join('')}
      </select>
    </div>
    <section class="transaction-list">
      ${transactions.length ? transactions.map(transactionCard).join('') : emptyState('No hay movimientos con estos filtros.')}
    </section>
  `;
}

function transactionCard(transaction) {
  const isExpense = transaction.amount < 0;

  return `
    <article class="transaction-card">
      <div class="transaction-main">
        <div>
          <strong>${escapeHtml(transaction.description)}</strong>
          <span>${formatDate(transaction.date)}${transaction.account ? ` · ${escapeHtml(transaction.account)}` : ''}</span>
        </div>
        <b class="${isExpense ? 'expense' : 'income'}">${money(transaction.amount)}</b>
      </div>
      <div class="transaction-actions">
        <label class="pill" style="--pill:${categoryColor(transaction.category)}">
          <span></span>
          <select data-transaction-category="${transaction.id}" aria-label="Categoría de ${escapeHtml(transaction.description)}">
            ${state.categories.map((category) => `<option ${transaction.category === category.name ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}
          </select>
        </label>
        <button class="text-button" data-delete="${transaction.id}">Eliminar</button>
      </div>
    </article>
  `;
}

function renderCategories() {
  return `
    <section class="panel">
      <div class="panel-title">
        <h2>Reglas de catalogación</h2>
        <span>${state.categories.length} categorías</span>
      </div>
      <div class="rules-list">
        ${state.categories.map((category, index) => `
          <article class="rule-card">
            <label>
              <span>Nombre</span>
              <input value="${escapeHtml(category.name)}" data-category-name="${index}" />
            </label>
            <label>
              <span>Palabras clave</span>
              <input value="${escapeHtml(category.keywords.join(', '))}" data-category-keywords="${index}" placeholder="mercadona, supermercado" />
            </label>
            <label class="color-line">
              <span>Color</span>
              <input type="color" value="${category.color}" data-category-color="${index}" />
            </label>
          </article>
        `).join('')}
      </div>
      <button class="primary-button full" data-action="add-category">Nueva categoría</button>
    </section>
  `;
}

function emptyState(text) {
  return `<div class="empty">${text}</div>`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function bindEvents() {
  app.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      state.activeTab = button.dataset.tab;
      render();
    });
  });

  app.querySelectorAll('[data-dashboard-category]').forEach((button) => {
    button.addEventListener('click', () => {
      state.filters.category = button.dataset.dashboardCategory;
      state.filters.query = '';
      state.filters.month = state.filters.dashboardMonth;
      state.activeTab = 'transactions';
      saveState();
      render();
    });
  });

  app.querySelectorAll('[data-dashboard-month]').forEach((button) => {
    button.addEventListener('click', () => {
      state.filters.dashboardMonth = button.dataset.dashboardMonth;
      saveState();
      render();
    });
  });

  app.querySelector('[data-dashboard-month-select]')?.addEventListener('change', (event) => {
    state.filters.dashboardMonth = event.target.value;
    saveState();
    render();
  });

  app.querySelector('[data-action="clear"]')?.addEventListener('click', () => {
    if (confirm('¿Borrar todos los movimientos guardados?')) {
      state.transactions = [];
      saveState();
      render();
    }
  });

  app.querySelector('[data-action="pick-file"]')?.addEventListener('click', () => {
    app.querySelector('#file-input')?.click();
  });

  app.querySelector('#file-input')?.addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (!file) return;
    try {
      const rows = await readFile(file);
      state.importPreview = mapRows(rows);
      render();
    } catch (error) {
      alert(error.message || 'No se ha podido leer el fichero.');
    }
  });

  app.querySelector('[data-action="confirm-import"]')?.addEventListener('click', () => {
    const existingKeys = new Set(state.transactions.map(transactionKey));
    const incoming = state.importPreview.filter((item) => !existingKeys.has(transactionKey(item)));
    state.transactions = [...state.transactions, ...incoming];
    state.importPreview = null;
    state.activeTab = 'dashboard';
    saveState();
    render();
  });

  app.querySelector('[data-action="cancel-import"]')?.addEventListener('click', () => {
    state.importPreview = null;
    render();
  });

  app.querySelectorAll('[data-field]').forEach((field) => {
    field.addEventListener('input', () => {
      state.filters[field.dataset.field] = field.value;
      saveState();
      render();
    });
  });

  app.querySelectorAll('[data-transaction-category]').forEach((select) => {
    select.addEventListener('change', () => {
      const transaction = state.transactions.find((item) => item.id === select.dataset.transactionCategory);
      if (transaction) transaction.category = select.value;
      saveState();
      render();
    });
  });

  app.querySelectorAll('[data-delete]').forEach((button) => {
    button.addEventListener('click', () => {
      state.transactions = state.transactions.filter((item) => item.id !== button.dataset.delete);
      saveState();
      render();
    });
  });

  app.querySelector('[data-action="add-category"]')?.addEventListener('click', () => {
    state.categories.push({ name: 'Nueva categoría', color: '#2f80ed', keywords: [] });
    saveState();
    render();
  });

  app.querySelectorAll('[data-category-name]').forEach((input) => {
    input.addEventListener('change', () => {
      const index = Number(input.dataset.categoryName);
      const oldName = state.categories[index].name;
      state.categories[index].name = input.value.trim() || oldName;
      state.transactions.forEach((transaction) => {
        if (transaction.category === oldName) transaction.category = state.categories[index].name;
      });
      saveState();
      render();
    });
  });

  app.querySelectorAll('[data-category-keywords]').forEach((input) => {
    input.addEventListener('change', () => {
      state.categories[Number(input.dataset.categoryKeywords)].keywords = input.value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      saveState();
    });
  });

  app.querySelectorAll('[data-category-color]').forEach((input) => {
    input.addEventListener('input', () => {
      state.categories[Number(input.dataset.categoryColor)].color = input.value;
      saveState();
      render();
    });
  });
}

function transactionKey(transaction) {
  const raw = transaction.raw || {};
  const notes = getRowValue(raw, Object.keys(raw), ['observaciones', 'notas', 'referencia']);
  const movement = getRowValue(raw, Object.keys(raw), ['movimiento', 'tipo']);
  return [transaction.date, transaction.description, transaction.amount, notes, movement].map((part) => String(part ?? '').trim()).join('|');
}

render();
