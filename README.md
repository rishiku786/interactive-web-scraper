# NovaScrape Studio - Interactive Web Scraping Program

NovaScrape Studio is an interactive, responsive, and premium web scraping application that enables users to fetch, parse, view, and export data from different websites through an intuitive dark glassmorphic web interface.

## Features

- **Dual Parsing Engine**:
  - **Static Mode (Axios + Cheerio)**: High-speed scraping of statically rendered web pages.
  - **Dynamic Mode (puppeteer-core)**: Fallback execution that spins up your local Google Chrome/Edge installation to parse JavaScript-rendered applications.
- **Real-Time Log Console**: Powered by **Server-Sent Events (SSE)**, providing a rolling console logs display of backend executions (connecting, fetching HTML, matching selectors, etc.).
- **Security & SSRF Protection**: Includes validation to prevent server-side request forgery (SSRF) by blocking internal network ranges (localhost, 192.168.x.x, etc.) and checking manual redirects.
- **Safeguards**: Caps extraction lists at **500 rows** to prevent memory leaks and browser freezes, and limits concurrent dynamic browser runs to a maximum of 3.
- **Interactive Visualizer**: Toggle between clean Spreadsheet Tables (with local pagination/sorting), visual Card Grids, and raw JSON views.
- **Local Persistence & Export**: Read logs and click historical scraping runs stored in `history.jsonl` on the server, and download datasets in **JSON** or **CSV** formats.

---

## Getting Started

### 1. Prerequisites
- **Node.js**: Verify that Node.js (v18+) is installed on your machine.
- **Web Browser**: For JavaScript Mode, you must have **Google Chrome** or **Microsoft Edge** installed in standard system directories.

### 2. Installation
Navigate to the project directory and install dependencies:
```bash
npm install
```

### 3. Running the Server
Start the server in production mode:
```bash
npm start
```
Or start in development mode with automatic restarts (via nodemon):
```bash
npm run dev
```

The application will launch on: **`http://localhost:3000`**

---

## Testing Preset Targets

We have pre-configured selectors and configurations for immediate testing. Choose one of the presets from the **Preset Templates** dropdown:

1. **Quotes to Scrape (Static)**
   - **Target URL**: `http://quotes.toscrape.com`
   - **JavaScript**: Disabled
   - **Fields Extracted**: Quote Text, Author, Tags

2. **Quotes to Scrape (JS Dynamic)**
   - **Target URL**: `http://quotes.toscrape.com/js/`
   - **JavaScript**: Enabled
   - **Fields Extracted**: Quote Text, Author (fully renders dynamic JS quotes)

3. **Books to Scrape (Static)**
   - **Target URL**: `http://books.toscrape.com`
   - **JavaScript**: Disabled
   - **Fields Extracted**: Book Title, Price, Availability, Book Details Page Link, Cover Image URL (renders images visually in the Card Grid and Table)

4. **Wikipedia Console Sales (Static)**
   - **Target URL**: `https://en.wikipedia.org/wiki/List_of_best-selling_game_consoles`
   - **JavaScript**: Disabled
   - **Fields Extracted**: Console Name, Manufacturer, Sold Count, Release Date
