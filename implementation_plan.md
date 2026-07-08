# Implementation Plan - Task 6: Interactive Web Scraping Studio (Revised V6)

An interactive, responsive web scraping application that enables users to fetch, parse, view, and export data from different websites through an intuitive and premium web interface.

---

## User Review Required

> [!IMPORTANT]
> ### 1. Puppeteer Browser Leak Prevention (Safe TTL Cleanup)
> If the 5-minute session TTL fires while a browser-based job is still active, removing it from cache would leak the headless Chrome process. We will ensure the browser is properly disposed of first:
> - **TTL Cleanup Logic**:
>   ```javascript
>   setTimeout(() => {
>     if (jobs[jobId]?.browser) {
>       jobs[jobId].browser.close().catch(() => {});
>     }
>     delete jobs[jobId];
>   }, 5 * 60 * 1000);
>   ```
>
> ### 2. Concurrency Safeguard (Max Browser Limit)
> Launching too many system browsers simultaneously could deplete server RAM and crash the program. We will implement a concurrency check:
> - **Concurrent Browser Cap**:
>   - We will define `let activeBrowsers = 0;` and a cap of `const MAX_BROWSERS = 3;`.
>   - If the user starts a JS-enabled scrape when `activeBrowsers >= MAX_BROWSERS`, we reject the request with `"Server busy — try after some time"`.
>   - We increment the counter right before spawning Puppeteer, and decrement it in a `finally` block when the browser closes.
>
> ### 3. EventSource Auto-Reconnect Prevention
> EventSource automatically reconnects by default when the stream ends. To prevent the frontend client from continuously hitting the backend route after a job completes:
> - **Frontend Logic**: In `app.js`, when receiving the `'done'` (or `'error'`) SSE event, we will explicitly invoke `es.close()` to terminate the connection gracefully.
>
> ### 4. Resource Cleanup / Job Cancellation on Client Disconnect
> To prevent wasted CPU and memory when a user closes a tab or aborts the request mid-scraping:
> - **Axios Cancellation**: We will associate Axios requests with an `AbortController` signal. If `req.on('close')` fires before the job finishes, we will invoke `controller.abort()` to terminate the HTTP fetch.
> - **Puppeteer Cancellation**: If a Puppeteer scraping session is active, we will intercept the disconnect and call `await browser.close()` or `await page.close()` to immediately terminate the headless browser process.
>
> ### 5. Robust JSONL Parser (No Crash on Corrupted Lines)
> If the server crashes mid-write, a line in `history.jsonl` might be partial or corrupt. To prevent the entire history endpoint from failing:
> - **Backend Parsing**: The `GET /api/history` route will read the file line-by-line, parsing each line inside a `try-catch` block, silently discarding any malformed JSON strings while loading the remaining valid runs.
>
> ### 6. SSE Logs Buffering (Race Condition Prevention)
> To handle cases where a static site is scraped in milliseconds before the client has connected to the stream:
> - **Logs Buffer**: In-memory job logs will buffer inside the `jobs[jobId]` cache. On connection, all buffered logs are flushed to the client immediately. If the job is already `done`, the final data payload is sent, and the connection is closed.
>
> ### 7. Safe History & Malformed Selector Protection
> - The history route will verify the existence of the file before reading it:
>   `if (!fs.existsSync('history.jsonl')) return res.json([]);`
> - Cheerio element lookups will run in `try-catch` blocks to catch selector syntax errors:
>   ```javascript
>   try {
>     $(selector).each((index, element) => { ... });
>   } catch (err) {
>     streamLog(jobId, `⚠️ Invalid CSS Selector: "${selector}"`);
>   }
>   ```
> - Generate UUIDs using the built-in `crypto.randomUUID()`.
> - Configure Puppeteer with `headless: 'shell'` (V22+ standard).

---

## Proposed Architecture & File Structure

We will implement this in the `Task 6` directory.

```
Task 6/
├── package.json               # Dependencies (express, cors, axios, cheerio, puppeteer-core, express-rate-limit, nodemon)
├── server.js                  # Express backend supporting concurrent caps, safe TTL cleanup, SSE, SSRF filters, history.jsonl, rate-limiting
├── README.md                  # Instructions for setup, running, presets, and requirements
└── public/                    # Frontend client-side resources
    ├── index.html             # Premium glassmorphic interface
    ├── style.css              # Custom Vanilla CSS tokens, dark mode, animations
    └── app.js                 # JS router for scraping streams, preset mapping, table renders, exports
```

---

## Proposed Changes

### Backend Setup

#### [NEW] [package.json](file:///c:/Users/Rishav/OneDrive/Desktop/Cognizify/Task%206/package.json)
```json
{
  "name": "interactive-web-scraper",
  "version": "1.0.0",
  "description": "Interactive Web Scraping Studio with SSE and puppeteer-core",
  "main": "server.js",
  "scripts": {
    "start": "node server.js",
    "dev": "nodemon server.js"
  },
  "dependencies": {
    "express": "^4.19.2",
    "cors": "^2.8.5",
    "axios": "^1.7.2",
    "cheerio": "^1.0.0",
    "puppeteer-core": "^22.12.1",
    "express-rate-limit": "^7.3.1"
  },
  "devDependencies": {
    "nodemon": "^3.1.4"
  }
}
```

#### [NEW] [server.js](file:///c:/Users/Rishav/OneDrive/Desktop/Cognizify/Task%206/server.js)
The server will feature:
1. **Rate Limiting**: Rate limit of 10 scrape requests/min per IP.
2. **SSRF Validator**: Parses URL hostnames, resolves them via Node's `dns` module, and rejects them if they fall into private/loopback/metadata subnets.
3. **Session State Cache with Buffer**: In-memory storage for active scraping jobs (5-minute TTL).
   - Initializes with `{ logs: [], done: false, data: null, error: null, res: null, abortController: null, browser: null }`.
   - **Leak Prevention**: Cleans up dynamically using `setTimeout` after 5 minutes, explicitly calling `.close()` on any active Puppeteer instance before deletion.
4. **Endpoint `POST /api/scrape/init`**:
   - Validates input URL and SSRF safety.
   - Generates a unique `jobId` using `crypto.randomUUID()`.
   - Starts the scraping task asynchronously in the background.
   - Returns the `jobId` to the client.
5. **Endpoint `GET /api/scrape/stream/:jobId`**:
   - Serves Server-Sent Events (SSE).
   - Adds listener for `req.on('close')`:
     - Sets `jobs[jobId].res = null`.
     - **Active Cancellation**: If `done` is false, triggers `jobs[jobId].abortController.abort()` (Axios) or calls `jobs[jobId].browser.close()` (Puppeteer) to immediately release system resources.
   - Flushes buffered logs immediately.
   - Sends new log lines as they occur or ends stream if already completed.
6. **Scraping Engine**:
   - Checks if `enableJs` is set.
   - **Concurrency Limit**: Tracks `activeBrowsers` counter. If JS is toggled and `activeBrowsers >= 3`, cancels execution and returns: `"Server busy — try after some time"`.
   - *Static Mode*: 
     - Instantiates an `AbortController` and stores it in `jobs[jobId].abortController`.
     - Uses `axios` with `maxRedirects: 0` and the abort signal.
     - For redirects (3xx), manually verifies target hostnames and IPs, fetching up to 5 hops maximum unless cancelled.
   - *Dynamic Mode*: 
     - Increments `activeBrowsers`.
     - Searches standard directories for Chrome/Edge executable.
     - **Fallback Check**: If browser path is not found, decrements counter, ends the job and streams an error: `"System browser not found. Please install Google Chrome."`
     - Launches `puppeteer-core` with `headless: 'shell'`, stores the browser instance in `jobs[jobId].browser`, intercepts requests to block dynamic SSRF redirects, and returns the fully rendered HTML.
     - In a `finally` block, decrements `activeBrowsers` and closes the browser context.
   - Applies Cheerio to extract data, wrapping element lookup in a try-catch block to handle malformed selectors.
   - Caps results at 500 items max.
7. **History Appender**:
   - Appends completion logs as single lines in JSONL format to `history.jsonl` using OS-atomic `fs.appendFile`.
8. **Endpoint `GET /api/history`**:
   - Verifies if `history.jsonl` exists. If not, returns `[]`.
   - Reads `history.jsonl` line-by-line. Each line is parsed inside a `try-catch` block to skip corrupted data.
9. **Explicit Error Messages Mapping**:
   The server will catch exceptions and map them to explicit, user-friendly responses:
   
   | Error Condition / Code | User-Friendly Message |
   | :--- | :--- |
   | `403 Forbidden` / Bot Block | `"Site blocked automated access"` |
   | `429 Too Many Requests` | `"Rate limited — try after some time"` |
   | Timeout (`ECONNABORTED` / puppeteer timeout) | `"Site took too long to respond"` |
   | SSL Error (`UNABLE_TO_VERIFY_LEAF_SIGNATURE` / `ERR_TLS_...`) | `"SSL Certificate invalid — cannot proceed"` |
   | SSRF Blocked / Private IP | `"⚠️ Private/internal URLs not allowed"` |

---

### Documentation Setup

#### [NEW] [README.md](file:///c:/Users/Rishav/OneDrive/Desktop/Cognizify/Task%206/README.md)
Contains:
- Step-by-step instructions to run `npm install` and `npm start` (or `npm run dev`).
- System browser requirements (need for Chrome/Edge for JS-rendering mode).
- Testing preset URLs (e.g. quotes.toscrape.com, books.toscrape.com).

---

### Frontend Design & UI System

The application will feature a modern, **high-fidelity dark glassmorphic design** utilizing a tailormade color palette:
- **Primary Color**: Deep Indigo (`#5850ec`) and Royal Blue (`#2563eb`) gradients.
- **Accent Color**: Neon Cyan (`#06b6d4`) for scraping states and data highlights.
- **Background**: Smooth radial gradient of dark slate (`#0b0f19`) and deep navy (`#111827`).
- **Glass Panel Styling**: Translucent containers with `backdrop-filter: blur(16px)` and subtle glowing borders (`rgba(255, 255, 255, 0.05)`).
- **Typography**: Clean, professional look using Google Fonts: *Outfit* and *JetBrains Mono* for code/selectors.

#### [NEW] [index.html](file:///c:/Users/Rishav/OneDrive/Desktop/Cognizify/Task%206/public/index.html)
A layout split into two functional sections:
- **Left Panel: Control Panel**
  - URL Input field with validation states.
  - Interactive selector presets (e.g. Scrape Book Titles, Scrape Authors/Quotes, custom configurations).
  - JS Toggle Switch: "Enable JavaScript Execution (uses system browser)"
  - Target Selector editor (interactive rows where users can define CSS selectors and map them to custom field names).
  - Limit results selector (10, 50, 100, Max 500).
  - Glowing Action Button: "Start Scraping" with a radar/loading pulse effect.
- **Right Panel: Results Dashboard**
  - **Live Status Console**: An animated terminal log showing execution steps in real-time.
  - **Stats Row**: Interactive indicator cards showing load time, total count, HTML size, and status code.
  - **Tabs**:
    - **Grid View**: Render results in visual cards (highly useful for image and text layouts).
    - **Table View**: A responsive data table with sorting, searching, and pagination.
    - **Raw Data (JSON)**: Beautiful syntax-highlighted JSON preview.
  - **Export Actions**: Float-aligned action buttons to export data to **CSV** or **JSON**.

#### [NEW] [style.css](file:///c:/Users/Rishav/OneDrive/Desktop/Cognizify/Task%206/public/style.css)
- Reset and core CSS custom properties.
- Dynamic keyframe animations for loading, pulsing, glowing effects, and card slide-ins.
- Glassmorphic panels, glowing input focus outlines, custom scrollbars, and terminal layout styling.

#### [NEW] [app.js](file:///c:/Users/Rishav/OneDrive/Desktop/Cognizify/Task%206/public/app.js)
Handle the user interactions:
- Connects to `/api/scrape/init` and establishes `EventSource` on `/api/scrape/stream/:jobId`.
- Updates the console output in real-time as SSE messages arrive.
- **Auto-Reconnect Prevention**: Listens to completion and error events on the stream and calls `es.close()` to prevent the browser from retrying.
- Visualizes the results, applying truncation warnings if 500 limit is hit.
- Implements export actions (CSV/JSON generation).
- Fetches and displays history from `GET /api/history` on load.

---

## Verification Plan

### Automated Tests
- Verify server startup and package installation.
- Check rate limiter activation and SSRF validation logic using test scripts.

### Manual Verification
- **Test SSE Real-Time Logs**: Run a scrape, verify that the console logs stream in one-by-one in real-time.
- **Test Auto-Reconnect**: Monitor browser network tools to ensure that when a scrape completes, the browser does not make repeated connection attempts to `/api/scrape/stream/:jobId`.
- **Test JS-Rendering (puppeteer-core)**: Scraping a basic static site vs a dynamic site. Ensure static site succeeds quickly and dynamic site successfully parses JS-rendered elements when JS is toggled ON.
- **Test Background Cancellation**: Start a long scrape, close the browser tab, and verify that the Node.js server immediately aborts the active Axios request or kills the Puppeteer process (no background leak).
- **Test Safe TTL Cleanup**: Manually trigger TTL callback while a Puppeteer session is active and check that the browser process closes correctly.
- **Test Concurrency Safeguard**: Open three tabs, start JS mode scrapers simultaneously, and verify that the fourth tab displays the message: `"Server busy — try after some time"`.
- **Test Malformed History Line**: Add a row of gibberish text to `history.jsonl` and verify `/api/history` still loads successfully by skipping it.
- **Test Chrome Fallback**: Manually simulate Chrome missing by changing path lookup in server code to trigger: `"System browser not found. Please install Google Chrome."`
- **Test SSRF Protection**: Input `http://localhost:3000` or `http://192.168.1.1` and verify that the request is blocked with a security warning.
- **Test Redirect SSRF**: Set up a domain redirecting to internal IP and verify it is blocked.
- **Test Limits**: Scrape a page containing >500 elements and verify truncation warning message.
- **Test Error Responses**: Scrape invalid domains, cause timeouts, or test SSL certification errors, and verify user-friendly explanations.
- **Test History Persistence**: Scrape in incognito mode, close page, reopen, and check that history remains loaded from `history.jsonl`.
