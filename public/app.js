// Application State
let scrapedData = [];
let filteredData = [];
let currentTab = 'table-tab';
let currentPage = 1;
const rowsPerPage = 10;
let eventSource = null;

// DOM Elements
const form = document.getElementById('scraper-form');
const urlInput = document.getElementById('target-url');
const jsToggle = document.getElementById('enable-js');
const presetSelector = document.getElementById('preset-selector');
const addSelectorBtn = document.getElementById('add-selector-row');
const selectorsList = document.getElementById('selectors-list');
const limitInput = document.getElementById('results-limit');
const startBtn = document.getElementById('start-btn');
const historyList = document.getElementById('history-list');

const terminalLogs = document.getElementById('terminal-logs');
const clearConsoleBtn = document.getElementById('clear-console-btn');

const statTime = document.getElementById('stat-time');
const statCount = document.getElementById('stat-count');
const statStatus = document.getElementById('stat-status');
const statSize = document.getElementById('stat-size');

const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanes = document.querySelectorAll('.tab-pane');
const searchFilter = document.getElementById('search-filter');
const exportBtn = document.getElementById('export-dropdown-btn');
const exportJsonBtn = document.getElementById('export-json');
const exportCsvBtn = document.getElementById('export-csv');
const exportDropdown = document.querySelector('.dropdown-export');
const truncationWarning = document.getElementById('truncation-warning');

const resultsTable = document.getElementById('results-table');
const resultsGrid = document.getElementById('results-grid');
const resultsJson = document.getElementById('results-json');

const paginationControls = document.getElementById('pagination-controls');
const paginationInfo = document.getElementById('pagination-info');
const prevPageBtn = document.getElementById('prev-page-btn');
const nextPageBtn = document.getElementById('next-page-btn');

const globalStatusIndicator = document.getElementById('global-status-indicator');
const globalStatusText = document.getElementById('global-status-text');

// Init application
document.addEventListener('DOMContentLoaded', () => {
  // Add a default selector row
  addSelectorRow();
  
  // Load scrape history
  loadHistory();

  // Initialize Lucide icons
  lucide.createIcons();
});

/**
 * Console Logs Helpers
 */
function appendConsoleLog(message, type = 'info') {
  const line = document.createElement('div');
  line.classList.add('terminal-line');

  if (message.startsWith('[SYSTEM]')) {
    line.classList.add('system-line');
  } else if (type === 'error') {
    line.classList.add('error-line');
  } else if (type === 'warning') {
    line.classList.add('warning-line');
  } else {
    line.classList.add('info-line');
  }

  line.textContent = message;
  terminalLogs.appendChild(line);
  terminalLogs.scrollTop = terminalLogs.scrollHeight;
}

clearConsoleBtn.addEventListener('click', () => {
  terminalLogs.innerHTML = '';
  appendConsoleLog('[SYSTEM] Console logs cleared.');
});

/**
 * Selector row management
 */
function addSelectorRow(name = '', selector = '', type = 'text', attrName = '') {
  const rowId = 'sel-' + Math.random().toString(36).substring(2, 9);
  
  const row = document.createElement('div');
  row.className = 'selector-row';
  row.id = rowId;
  
  row.innerHTML = `
    <button type="button" class="btn-remove" onclick="removeSelectorRow('${rowId}')">×</button>
    <div class="input-wrapper">
      <input type="text" placeholder="Field Name (e.g. title)" class="sel-name" value="${name}" required autocomplete="off">
    </div>
    <div class="input-wrapper">
      <input type="text" placeholder="CSS Selector (e.g. h1.title)" class="sel-selector" value="${selector}" required autocomplete="off">
    </div>
    <div>
      <select class="sel-type" onchange="toggleAttrInput('${rowId}')">
        <option value="text" ${type === 'text' ? 'selected' : ''}>Text Content</option>
        <option value="attr" ${type === 'attr' ? 'selected' : ''}>HTML Attribute</option>
      </select>
    </div>
    <div class="attr-input-wrapper ${type === 'attr' ? '' : 'hidden'}">
      <div class="input-wrapper">
        <input type="text" placeholder="Attribute Name (e.g. href)" class="sel-attr" value="${attrName}">
      </div>
    </div>
  `;
  
  selectorsList.appendChild(row);
}

addSelectorBtn.addEventListener('click', () => addSelectorRow());

window.removeSelectorRow = function(rowId) {
  const row = document.getElementById(rowId);
  if (row) {
    if (selectorsList.children.length > 1) {
      row.remove();
    } else {
      appendConsoleLog('[SYSTEM] Warning: You must keep at least one selector field.', 'warning');
    }
  }
};

window.toggleAttrInput = function(rowId) {
  const row = document.getElementById(rowId);
  if (row) {
    const typeSelect = row.querySelector('.sel-type');
    const attrInput = row.querySelector('.attr-input-wrapper');
    if (typeSelect.value === 'attr') {
      attrInput.classList.remove('hidden');
    } else {
      attrInput.classList.add('hidden');
    }
  }
};

/**
 * Preset Scraper Templates mapping
 */
const presets = {
  quotes: {
    url: 'http://quotes.toscrape.com',
    js: false,
    limit: 100,
    selectors: [
      { name: 'quote', selector: '.quote span.text', type: 'text', attr: '' },
      { name: 'author', selector: '.quote small.author', type: 'text', attr: '' },
      { name: 'tags', selector: '.quote .tags', type: 'text', attr: '' }
    ]
  },
  'quotes-js': {
    url: 'http://quotes.toscrape.com/js/',
    js: true,
    limit: 100,
    selectors: [
      { name: 'quote', selector: '.quote span.text', type: 'text', attr: '' },
      { name: 'author', selector: '.quote small.author', type: 'text', attr: '' }
    ]
  },
  books: {
    url: 'http://books.toscrape.com',
    js: false,
    limit: 20,
    selectors: [
      { name: 'title', selector: '.product_pod h3 a', type: 'attr', attr: 'title' },
      { name: 'price', selector: '.product_pod .price_color', type: 'text', attr: '' },
      { name: 'availability', selector: '.product_pod .instock.availability', type: 'text', attr: '' },
      { name: 'link', selector: '.product_pod h3 a', type: 'attr', attr: 'href' },
      { name: 'image', selector: '.product_pod .image_container img', type: 'attr', attr: 'src' }
    ]
  },
  wikipedia: {
    url: 'https://en.wikipedia.org/wiki/List_of_best-selling_game_consoles',
    js: false,
    limit: 50,
    selectors: [
      { name: 'console', selector: '.wikitable:first-of-type tbody tr td:nth-child(1) a', type: 'text', attr: '' },
      { name: 'manufacturer', selector: '.wikitable:first-of-type tbody tr td:nth-child(2)', type: 'text', attr: '' },
      { name: 'sold', selector: '.wikitable:first-of-type tbody tr td:nth-child(3)', type: 'text', attr: '' },
      { name: 'release', selector: '.wikitable:first-of-type tbody tr td:nth-child(4)', type: 'text', attr: '' }
    ]
  }
};

presetSelector.addEventListener('change', (e) => {
  const selected = e.target.value;
  if (selected === 'custom') return;

  const config = presets[selected];
  if (!config) return;

  // Populate form fields
  urlInput.value = config.url;
  jsToggle.checked = config.js;
  limitInput.value = config.limit;

  // Clear existing selector rows and populate presets
  selectorsList.innerHTML = '';
  config.selectors.forEach(sel => {
    addSelectorRow(sel.name, sel.selector, sel.type, sel.attr);
  });

  appendConsoleLog(`[SYSTEM] Loaded preset template: "${presetSelector.options[presetSelector.selectedIndex].text}"`);
});

/**
 * Submit Scraper Execution
 */
startBtn.addEventListener('click', async () => {
  const url = urlInput.value;
  const enableJs = jsToggle.checked;
  const limit = parseInt(limitInput.value) || 500;

  if (!url || !form.checkValidity()) {
    form.reportValidity();
    return;
  }

  // Compile CSS selectors inputs
  const selectorRows = selectorsList.querySelectorAll('.selector-row');
  const selectors = [];
  let valid = true;

  selectorRows.forEach(row => {
    const name = row.querySelector('.sel-name').value.trim();
    const selector = row.querySelector('.sel-selector').value.trim();
    const type = row.querySelector('.sel-type').value;
    const attrName = row.querySelector('.sel-attr').value.trim();

    if (!name || !selector) {
      valid = false;
      return;
    }

    if (type === 'attr' && !attrName) {
      valid = false;
      return;
    }

    selectors.push({
      name,
      selector,
      type,
      attrName: type === 'attr' ? attrName : undefined
    });
  });

  if (!valid || selectors.length === 0) {
    appendConsoleLog('[SYSTEM] Error: Please configure all selector fields correctly.', 'error');
    return;
  }

  try {
    // Reset indicators and controls
    setScrapeState(true);
    clearStats();
    appendConsoleLog(`[SYSTEM] Initializing scraping session to server...`);

    // Close any previous SSE connection
    if (eventSource) {
      eventSource.close();
    }

    // Initialize scraping task
    const initRes = await fetch('/api/scrape/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, selectors, enableJs, limit })
    });

    const initData = await initRes.json();

    if (!initRes.ok) {
      throw new Error(initData.error || 'Server rejected request');
    }

    const jobId = initData.jobId;
    appendConsoleLog(`[SYSTEM] Job session created. Job ID: ${jobId}`);
    
    // Connect to SSE stream
    connectToEventStream(jobId);

  } catch (err) {
    appendConsoleLog(`[SYSTEM] Initialization Failed: ${err.message}`, 'error');
    setScrapeState(false, false);
  }
});

function setScrapeState(isScraping, isSuccess = null) {
  const icon = startBtn.querySelector('.btn-icon-right');
  if (isScraping) {
    startBtn.disabled = true;
    startBtn.querySelector('.btn-text').textContent = 'Scraping...';
    if (icon) {
      icon.outerHTML = `<i data-lucide="loader" class="btn-icon-right btn-spinner"></i>`;
      lucide.createIcons();
    }
    
    globalStatusIndicator.className = 'status-indicator scraping';
    globalStatusText.textContent = 'Scraping dynamic target...';
    
    searchFilter.disabled = true;
    exportBtn.disabled = true;
  } else {
    startBtn.disabled = false;
    startBtn.querySelector('.btn-text').textContent = 'Execute Scraper';
    if (icon) {
      icon.outerHTML = `<i data-lucide="play" class="btn-icon-right"></i>`;
      lucide.createIcons();
    }
    
    if (isSuccess === true) {
      globalStatusIndicator.className = 'status-indicator success';
      globalStatusText.textContent = 'Scrape complete';
    } else if (isSuccess === false) {
      globalStatusIndicator.className = 'status-indicator error';
      globalStatusText.textContent = 'Scrape failed';
    } else {
      globalStatusIndicator.className = 'status-indicator idle';
      globalStatusText.textContent = 'Ready to Scrape';
    }
  }
}


/**
 * Server-Sent Events listener
 */
function connectToEventStream(jobId) {
  eventSource = new EventSource(`/api/scrape/stream/${jobId}`);

  // Monitor logs
  eventSource.addEventListener('log', (e) => {
    try {
      const payload = JSON.parse(e.data);
      appendConsoleLog(payload.log, payload.type);
    } catch (err) {}
  });

  // Scraping complete success
  eventSource.addEventListener('done', (e) => {
    try {
      const payload = JSON.parse(e.data);
      eventSource.close(); // Prevent browser from auto-reconnecting

      scrapedData = payload.data || [];
      filteredData = [...scrapedData];
      currentPage = 1;

      // Populate statistics
      statTime.textContent = payload.stats.durationMs + ' ms';
      statCount.textContent = payload.stats.itemCount;
      statStatus.textContent = payload.stats.statusCode;
      statSize.textContent = payload.stats.htmlSizeKb + ' KB';

      // Truncation limit warning
      if (payload.warning) {
        truncationWarning.classList.remove('hidden');
        document.getElementById('warning-text').textContent = payload.warning;
      } else {
        truncationWarning.classList.add('hidden');
      }

      // Render Views
      renderAllViews();
      
      // Enable toolbar controls
      searchFilter.disabled = false;
      exportBtn.disabled = false;

      appendConsoleLog(`[SYSTEM] Scrape finished successfully. Loaded ${scrapedData.length} records.`);
      setScrapeState(false, true);

      // Refresh history list
      loadHistory();

    } catch (err) {
      appendConsoleLog(`[SYSTEM] Data parsing failed: ${err.message}`, 'error');
      setScrapeState(false, false);
    }
  });

  // Scraping failed error
  eventSource.addEventListener('error', (e) => {
    eventSource.close(); // Prevent browser from auto-reconnecting
    let errMsg = "SSE Connection closed unexpectedly.";
    
    if (e.data) {
      try {
        const payload = JSON.parse(e.data);
        errMsg = payload.error;
      } catch (err) {}
    }
    
    appendConsoleLog(`[SYSTEM] Error event received: ${errMsg}`, 'error');
    
    statTime.textContent = '-';
    statCount.textContent = '0';
    statStatus.textContent = 'FAIL';
    statSize.textContent = '-';
    truncationWarning.classList.add('hidden');

    setScrapeState(false, false);
  });
}

function clearStats() {
  statTime.textContent = '-';
  statCount.textContent = '-';
  statStatus.textContent = '-';
  statSize.textContent = '-';
  truncationWarning.classList.add('hidden');
}

/**
 * Rendering logic
 */
function renderAllViews() {
  renderTable();
  renderGrid();
  renderRawJson();
}

// Check if string matches image patterns
function isImageUrl(val) {
  if (typeof val !== 'string') return false;
  const cleanVal = val.toLowerCase().split('?')[0];
  return cleanVal.endsWith('.jpg') || 
         cleanVal.endsWith('.jpeg') || 
         cleanVal.endsWith('.png') || 
         cleanVal.endsWith('.gif') || 
         cleanVal.endsWith('.webp') ||
         val.startsWith('data:image/');
}

// Check if string matches URL patterns
function isWebUrl(val) {
  if (typeof val !== 'string') return false;
  return val.startsWith('http://') || val.startsWith('https://');
}

/**
 * 1. Table View rendering with pagination
 */
function renderTable() {
  if (filteredData.length === 0) {
    resultsTable.querySelector('thead').innerHTML = `<tr><th class="empty-header">No Results Match</th></tr>`;
    resultsTable.querySelector('tbody').innerHTML = `
      <tr>
        <td class="empty-cell">
          <div class="no-data-msg">
            <i data-lucide="info"></i>
            <p>No records found matching your filters</p>
          </div>
        </td>
      </tr>
    `;
    paginationControls.style.display = 'none';
    lucide.createIcons();
    return;
  }

  // Get keys from first item
  const keys = Object.keys(filteredData[0]);
  
  // Render table headers
  let theadHTML = '<tr>';
  theadHTML += `<th>#</th>`; // Index column
  keys.forEach(k => {
    theadHTML += `<th>${k}</th>`;
  });
  theadHTML += '</tr>';
  resultsTable.querySelector('thead').innerHTML = theadHTML;

  // Render paginated rows
  const startIndex = (currentPage - 1) * rowsPerPage;
  const endIndex = Math.min(startIndex + rowsPerPage, filteredData.length);
  const pageData = filteredData.slice(startIndex, endIndex);

  let tbodyHTML = '';
  pageData.forEach((row, rowIdx) => {
    tbodyHTML += '<tr>';
    tbodyHTML += `<td>${startIndex + rowIdx + 1}</td>`;
    
    keys.forEach(k => {
      const val = row[k];
      if (isImageUrl(val)) {
        tbodyHTML += `<td><img src="${val}" alt="Scraped Image" class="table-img" onerror="this.src='https://placehold.co/60x60?text=No+Img'"></td>`;
      } else if (isWebUrl(val)) {
        tbodyHTML += `<td><a href="${val}" target="_blank" class="table-link">${val}</a></td>`;
      } else {
        tbodyHTML += `<td>${val || '<span class="text-muted">empty</span>'}</td>`;
      }
    });
    tbodyHTML += '</tr>';
  });

  resultsTable.querySelector('tbody').innerHTML = tbodyHTML;

  // Render pagination controls
  paginationControls.style.display = 'flex';
  paginationInfo.textContent = `Showing ${startIndex + 1}-${endIndex} of ${filteredData.length} entries`;
  
  prevPageBtn.disabled = currentPage === 1;
  nextPageBtn.disabled = endIndex >= filteredData.length;
}

prevPageBtn.addEventListener('click', () => {
  if (currentPage > 1) {
    currentPage--;
    renderTable();
  }
});

nextPageBtn.addEventListener('click', () => {
  const maxPages = Math.ceil(filteredData.length / rowsPerPage);
  if (currentPage < maxPages) {
    currentPage++;
    renderTable();
  }
});

/**
 * 2. Card Grid Rendering
 */
function renderGrid() {
  if (filteredData.length === 0) {
    resultsGrid.innerHTML = `
      <div class="no-data-msg cell-height">
        <i data-lucide="info"></i>
        <p>No records found matching your filters</p>
      </div>
    `;
    lucide.createIcons();
    return;
  }

  const keys = Object.keys(filteredData[0]);
  
  // Attempt to find fields that could represent image and title
  const imgKey = keys.find(k => k.toLowerCase().includes('image') || k.toLowerCase().includes('img') || k.toLowerCase().includes('src')) || keys.find(k => isImageUrl(filteredData[0][k]));
  const titleKey = keys.find(k => k.toLowerCase().includes('title') || k.toLowerCase().includes('name') || k.toLowerCase().includes('quote')) || keys[0];

  let gridHTML = '';
  
  filteredData.forEach((row, idx) => {
    const cardImg = imgKey ? row[imgKey] : null;
    const cardTitle = titleKey ? row[titleKey] : `Record #${idx + 1}`;
    
    gridHTML += `
      <div class="grid-card" style="animation-delay: ${Math.min(idx * 0.05, 1)}s">
        ${cardImg ? `
          <div class="grid-card-img-wrapper">
            <img src="${cardImg}" class="grid-card-img" alt="${cardTitle}" onerror="this.src='https://placehold.co/300x160?text=No+Image+Available'">
          </div>
        ` : ''}
        <div class="grid-card-fields">
    `;

    // Render other fields inside cards
    keys.forEach(k => {
      const val = row[k];
      const isTitle = k === titleKey;
      const isImage = k === imgKey;

      if (isImage) return; // Skip image URL rendering text row if shown in header

      gridHTML += `
        <div class="grid-field-row">
          <span class="grid-field-label">${k}</span>
          ${isTitle ? `
            <span class="grid-field-value highlight">${val || '—'}</span>
          ` : isWebUrl(val) ? `
            <a href="${val}" target="_blank" class="table-link grid-field-value">${val}</a>
          ` : `
            <span class="grid-field-value">${val || '—'}</span>
          `}
        </div>
      `;
    });

    gridHTML += `
        </div>
      </div>
    `;
  });

  resultsGrid.innerHTML = gridHTML;
}

/**
 * 3. Raw JSON Viewer
 */
function renderRawJson() {
  if (filteredData.length === 0) {
    resultsJson.textContent = '// No data loaded';
    return;
  }
  resultsJson.textContent = JSON.stringify(filteredData, null, 2);
}

/**
 * Filter Input Action
 */
searchFilter.addEventListener('input', (e) => {
  const query = e.target.value.toLowerCase().trim();
  
  if (!query) {
    filteredData = [...scrapedData];
  } else {
    filteredData = scrapedData.filter(row => {
      return Object.values(row).some(val => 
        String(val).toLowerCase().includes(query)
      );
    });
  }

  currentPage = 1;
  renderAllViews();
});

/**
 * Tabs Actions
 */
tabButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    tabButtons.forEach(b => b.classList.remove('active'));
    tabPanes.forEach(p => p.classList.remove('active'));

    btn.classList.add('active');
    const tabId = btn.getAttribute('data-tab');
    document.getElementById(tabId).classList.add('active');
    currentTab = tabId;
  });
});

/**
 * Export Logic
 */
// Toggle export dropdown
exportBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  exportDropdown.classList.toggle('show');
});

document.addEventListener('click', () => {
  exportDropdown.classList.remove('show');
});

// JSON Export
exportJsonBtn.addEventListener('click', () => {
  if (filteredData.length === 0) return;
  const jsonStr = JSON.stringify(filteredData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  triggerDownload(blob, 'scraped-data.json');
});

// CSV Export
exportCsvBtn.addEventListener('click', () => {
  if (filteredData.length === 0) return;
  
  const keys = Object.keys(filteredData[0]);
  let csvContent = '';
  
  // Headers
  csvContent += keys.map(k => `"${k.replace(/"/g, '""')}"`).join(',') + '\n';
  
  // Rows
  filteredData.forEach(row => {
    const rowValues = keys.map(k => {
      const val = row[k] || '';
      return `"${String(val).replace(/"/g, '""')}"`;
    });
    csvContent += rowValues.join(',') + '\n';
  });

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, 'scraped-data.csv');
});

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * History List Loader
 */
async function loadHistory() {
  try {
    const res = await fetch('/api/history');
    if (!res.ok) throw new Error("History fetch failed");
    
    const list = await res.json();
    if (list.length === 0) {
      historyList.innerHTML = '<div class="history-empty">No previous scrapes recorded</div>';
      return;
    }

    let historyHTML = '';
    list.slice(0, 10).forEach(item => {
      const formattedDate = new Date(item.timestamp).toLocaleString();
      historyHTML += `
        <div class="history-item" onclick="loadHistoryPreset('${item.url}', ${item.enableJs})">
          <div class="history-url" title="${item.url}">${item.url}</div>
          <div class="history-meta">
            <span class="success">${item.itemCount} items</span>
            <span>${item.durationMs}ms</span>
            ${item.enableJs ? '<span class="js-badge">JS</span>' : ''}
          </div>
          <div class="history-meta">
            <span>Status: ${item.statusCode}</span>
            <span>${formattedDate.split(',')[0]}</span>
          </div>
        </div>
      `;
    });

    historyList.innerHTML = historyHTML;
  } catch (err) {
    historyList.innerHTML = '<div class="history-empty text-rose">Failed to load history</div>';
  }
}

// Click history row to auto populate values
window.loadHistoryPreset = function(url, enableJs) {
  urlInput.value = url;
  jsToggle.checked = !!enableJs;
  
  // Set preset selector to custom
  presetSelector.value = 'custom';
  
  appendConsoleLog(`[SYSTEM] Loaded scraping URL from history log: ${url}`);
};
