const express = require('express');
const cors = require('cors');
const axios = require('axios');
const cheerio = require('cheerio');
const puppeteer = require('puppeteer-core');
const { rateLimit } = require('express-rate-limit');
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const net = require('net');
const crypto = require('crypto');
const http = require('http');
const https = require('https');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// History File Path
const HISTORY_FILE = path.join(__dirname, 'history.jsonl');

// In-memory Job Sessions Cache
const jobs = {};

// Concurrency Variables
let activeBrowsers = 0;
const MAX_BROWSERS = 3;

// Rate Limiter for Scrape Init
const scrapeLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 10, // Limit each IP to 10 init requests per minute
  message: { error: "Rate limited — try after some time" },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * IP and SSRF Validation Helpers
 */
function isPrivateIP(ip) {
  if (!ip) return true;
  
  if (ip.startsWith('::ffff:')) {
    ip = ip.substring(7);
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;

    // Loopback: 127.0.0.0/8
    if (parts[0] === 127) return true;
    // Private network: 10.0.0.0/8
    if (parts[0] === 10) return true;
    // Private network: 172.16.0.0/12
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    // Private network: 192.168.0.0/16
    if (parts[0] === 192 && parts[1] === 168) return true;
    // Link-local: 169.254.0.0/16
    if (parts[0] === 169 && parts[1] === 254) return true;
    // Local Broadcast/Reserved: 0.0.0.0/8
    if (parts[0] === 0) return true;

    return false;
  }

  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    // Loopback ::1
    if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') return true;
    // Link-local fe80::/10
    if (normalized.startsWith('fe80:')) return true;
    // Unique Local Address fc00::/7
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;

    return false;
  }

  return true; // Block unknown formats
}

function resolveDNS(hostname) {
  return new Promise((resolve, reject) => {
    dns.lookup(hostname, { all: true }, (err, addresses) => {
      if (err) return reject(err);
      resolve(addresses.map(a => a.address));
    });
  });
}

async function validateURLSafety(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error("Protocol must be HTTP or HTTPS.");
    }
    const hostname = parsed.hostname;
    // If it's a direct IP, validate it immediately
    if (net.isIP(hostname)) {
      if (isPrivateIP(hostname)) {
        throw new Error("Private/internal URLs not allowed");
      }
    } else {
      const ips = await resolveDNS(hostname);
      for (const ip of ips) {
        if (isPrivateIP(ip)) {
          throw new Error("Private/internal URLs not allowed");
        }
      }
    }
    return parsed;
  } catch (err) {
    if (err.message.includes("Private/internal URLs not allowed")) {
      throw err;
    }
    throw new Error("Invalid URL or domain resolution failed.");
  }
}

/**
 * Locate Chrome/Edge Binary on Host OS
 */
function findSystemBrowser() {
  const platform = process.platform;
  let paths = [];

  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env.PROGRAMFILES_X86 || 'C:\\Program Files (x86)';

    paths = [
      path.join(programFiles, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(programFilesX86, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(localAppData, 'Google\\Chrome\\Application\\chrome.exe'),
      path.join(programFilesX86, 'Microsoft\\Edge\\Application\\msedge.exe'),
      path.join(programFiles, 'Microsoft\\Edge\\Application\\msedge.exe'),
    ];
  } else if (platform === 'darwin') {
    paths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ];
  } else if (platform === 'linux') {
    paths = [
      '/usr/bin/google-chrome',
      '/usr/bin/chromium-browser',
      '/usr/bin/chromium',
    ];
  }

  for (const p of paths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

/**
 * Log Helper
 */
function streamLog(jobId, logText, type = 'info') {
  const job = jobs[jobId];
  if (!job) return;

  const timestamp = new Date().toISOString();
  const formattedLog = `[${timestamp}] ${logText}`;
  job.logs.push(formattedLog);

  if (job.res && !job.res.writableEnded) {
    job.res.write(`event: log\ndata: ${JSON.stringify({ log: formattedLog, type })}\n\n`);
  }
}

/**
 * Endpoint to Initialize Scraping Job
 */
app.post('/api/scrape/init', scrapeLimiter, async (req, res) => {
  const { url, selectors, enableJs, limit = 500 } = req.body;

  if (!url) {
    return res.status(400).json({ error: "URL is required" });
  }

  if (!selectors || !Array.isArray(selectors) || selectors.length === 0) {
    return res.status(400).json({ error: "At least one selector is required" });
  }

  // Enforce Max Results Cap
  const maxLimit = Math.min(parseInt(limit) || 500, 500);

  let validatedUrl;
  try {
    validatedUrl = await validateURLSafety(url);
  } catch (err) {
    return res.status(400).json({ error: err.message === "Private/internal URLs not allowed" ? "⚠️ Private/internal URLs not allowed" : err.message });
  }

  // Generate Unique Job ID
  const jobId = crypto.randomUUID();

  // Create Job session
  jobs[jobId] = {
    url: validatedUrl.href,
    selectors,
    enableJs: !!enableJs,
    limit: maxLimit,
    logs: [],
    done: false,
    data: null,
    error: null,
    res: null,
    abortController: new AbortController(),
    browser: null
  };

  // 5-minute TTL Garbage Collection (Prevent memory leak)
  setTimeout(() => {
    if (jobs[jobId]) {
      console.log(`GC: Deleting job ${jobId}`);
      if (jobs[jobId].browser) {
        jobs[jobId].browser.close().catch(() => {});
      }
      if (jobs[jobId].abortController) {
        jobs[jobId].abortController.abort();
      }
      delete jobs[jobId];
    }
  }, 5 * 60 * 1000);

  // Trigger Asynchronous Scrape Task in Background
  runScrapeTask(jobId);

  res.json({ jobId });
});

/**
 * SSE Stream Endpoint
 */
app.get('/api/scrape/stream/:jobId', (req, res) => {
  const { jobId } = req.params;
  const job = jobs[jobId];

  if (!job) {
    return res.status(404).json({ error: "Job session not found or expired" });
  }

  // Setup SSE Headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Content-Encoding': 'none',
  });
  res.write('\n');

  job.res = res;

  // Flush buffered logs immediately
  job.logs.forEach(logLine => {
    res.write(`event: log\ndata: ${JSON.stringify({ log: logLine, type: 'info' })}\n\n`);
  });

  // Client connection closed cleanup
  req.on('close', () => {
    console.log(`Client disconnected from job stream: ${jobId}`);
    if (jobs[jobId]) {
      jobs[jobId].res = null;
      // Abort backend tasks if client disconnected and job is not done
      if (!jobs[jobId].done) {
        if (jobs[jobId].abortController) {
          jobs[jobId].abortController.abort();
        }
        if (jobs[jobId].browser) {
          jobs[jobId].browser.close().catch(() => {});
        }
      }
    }
  });

  // If job completed before client connection was established, send final payload immediately
  if (job.done) {
    if (job.error) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: job.error })}\n\n`);
    } else {
      res.write(`event: done\ndata: ${JSON.stringify({ data: job.data, stats: job.stats, warning: job.warning })}\n\n`);
    }
    res.end();
  }
});

/**
 * Endpoint to Get History
 */
app.get('/api/history', (req, res) => {
  if (!fs.existsSync(HISTORY_FILE)) {
    return res.json([]);
  }

  try {
    const fileContent = fs.readFileSync(HISTORY_FILE, 'utf8');
    const lines = fileContent.trim().split('\n');
    const history = [];

    lines.forEach(line => {
      if (!line.trim()) return;
      try {
        history.push(JSON.parse(line));
      } catch (err) {
        // Skip corrupted JSONL line gracefully
        console.error("Skipping malformed history entry:", err.message);
      }
    });

    // Return history in reverse chronological order
    res.json(history.reverse());
  } catch (err) {
    res.status(500).json({ error: "Failed to read history" });
  }
});

/**
 * Scraping Engine
 */
async function runScrapeTask(jobId) {
  const job = jobs[jobId];
  if (!job) return;

  const startTime = Date.now();
  let html = '';
  let statusCode = 200;

  try {
    streamLog(jobId, `Starting scraping job for: ${job.url}`);
    
    if (job.enableJs) {
      // Dynamic mode using puppeteer-core
      streamLog(jobId, `JavaScript execution enabled. Looking for system browser...`);
      const browserPath = findSystemBrowser();

      if (!browserPath) {
        throw new Error("System browser not found. Please install Google Chrome.");
      }

      // Check Concurrency Limit
      if (activeBrowsers >= MAX_BROWSERS) {
        throw new Error("Server busy — try after some time");
      }

      activeBrowsers++;
      streamLog(jobId, `Launching browser (Active: ${activeBrowsers}/${MAX_BROWSERS})...`);

      try {
        job.browser = await puppeteer.launch({
          executablePath: browserPath,
          headless: 'shell',
          args: ['--no-sandbox', '--disable-setuid-sandbox']
        });

        const page = await job.browser.newPage();
        
        // Intercept requests for Redirect SSRF protection
        await page.setRequestInterception(true);
        page.on('request', async (request) => {
          try {
            const reqUrl = request.url();
            // Validate the URL is safe
            await validateURLSafety(reqUrl);
            request.continue();
          } catch (err) {
            streamLog(jobId, `Blocked dynamic request to unsafe URL: ${request.url()}`, 'error');
            request.abort('blockedbyclient');
          }
        });

        streamLog(jobId, `Navigating to website...`);
        // Use AbortController signal connection to monitor cancels
        page.setDefaultTimeout(15000); // 15 seconds limit
        
        const response = await page.goto(job.url, { waitUntil: 'networkidle2' });
        statusCode = response ? response.status() : 200;
        
        streamLog(jobId, `Page loaded successfully. Capturing HTML...`);
        html = await page.content();
      } finally {
        activeBrowsers--;
        if (job.browser) {
          await job.browser.close();
          job.browser = null;
        }
        streamLog(jobId, `Closed browser instance (Active: ${activeBrowsers}/${MAX_BROWSERS})`);
      }

    } else {
      // Static mode using Axios
      streamLog(jobId, `Requesting static page content...`);
      
      let currentUrl = job.url;
      let redirectsCount = 0;
      let finalResponse;

      // Manual Redirect Loop for SSRF safety
      while (redirectsCount <= 5) {
        try {
          finalResponse = await axios.get(currentUrl, {
            timeout: 10000, // 10 seconds timeout
            signal: job.abortController.signal,
            maxRedirects: 0, // Disable automatic redirect follow
            validateStatus: (status) => status >= 200 && status < 400,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
            }
          });

          // Handle redirect status codes manually
          if (finalResponse.status >= 300 && finalResponse.status < 400) {
            const redirectUrl = finalResponse.headers.location;
            if (!redirectUrl) {
              break;
            }

            // Resolve relative URLs
            const resolvedUrl = new URL(redirectUrl, currentUrl).href;
            streamLog(jobId, `Following redirect: ${currentUrl} -> ${resolvedUrl}`);
            
            // Validate the redirect target is safe
            await validateURLSafety(resolvedUrl);
            
            currentUrl = resolvedUrl;
            redirectsCount++;
          } else {
            // 2xx response
            break;
          }
        } catch (axiosError) {
          // Re-throw to main handler
          throw axiosError;
        }
      }

      if (redirectsCount > 5) {
        throw new Error("Redirect loop detected (exceeded 5 redirects)");
      }

      statusCode = finalResponse.status;
      html = finalResponse.data;
      streamLog(jobId, `Page fetched successfully (Status: ${statusCode})`);
    }

    // Extraction using Cheerio
    streamLog(jobId, `Parsing HTML content...`);
    const $ = cheerio.load(html);
    const results = [];
    let limitExceeded = false;

    // We assume the selectors extract rows.
    // If the selector config targets a single list container, we map elements.
    // To make it flexible: we look at selectors. Say selector[0] is the row wrapper (or we map index-by-index)
    // If selectors are e.g.:
    // [
    //   { name: "title", selector: "h1" },
    //   { name: "link", selector: "a" }
    // ]
    // We will extract all matches for each selector and align them in objects,
    // or let the user target items. To support tabular structure, we align by index.
    // If user has a row container, we evaluate within that.
    // To accommodate both list preset (books, quotes) and general CSS selectors,
    // we see if there is a main parent element (implied or chosen).
    // Let's do a robust tabular extraction:
    // We try to find the best match alignment or run each selector independently and pair them by index.
    // Pairing by index is extremely simple and works perfectly for books/quotes.
    // Let's do index-based alignment up to max limit.
    const tempStore = {};
    let maxFound = 0;

    job.selectors.forEach(selObj => {
      tempStore[selObj.name] = [];
      try {
        $(selObj.selector).each((idx, elem) => {
          if (idx >= job.limit) {
            limitExceeded = true;
            return false; // break cheerio loop
          }
          let val = '';
          if (selObj.type === 'attr' && selObj.attrName) {
            val = $(elem).attr(selObj.attrName) || '';
            // Resolve relative URLs for links and images
            if (selObj.attrName === 'href' || selObj.attrName === 'src') {
              try {
                val = new URL(val, job.url).href;
              } catch (e) {}
            }
          } else {
            val = $(elem).text().trim();
          }
          tempStore[selObj.name].push(val);
        });

        if (tempStore[selObj.name].length > maxFound) {
          maxFound = tempStore[selObj.name].length;
        }
      } catch (selErr) {
        streamLog(jobId, `⚠️ Invalid CSS Selector for "${selObj.name}": "${selObj.selector}"`, 'warning');
      }
    });

    // Merge into list of objects
    for (let i = 0; i < maxFound; i++) {
      const row = {};
      job.selectors.forEach(selObj => {
        row[selObj.name] = tempStore[selObj.name][i] || '';
      });
      results.push(row);
    }

    const duration = Date.now() - startTime;
    streamLog(jobId, `Extracted ${results.length} rows in ${duration}ms`);

    job.done = true;
    job.data = results;
    job.stats = {
      durationMs: duration,
      itemCount: results.length,
      statusCode: statusCode,
      htmlSizeKb: Math.round(html.length / 1024 * 10) / 10
    };
    job.warning = limitExceeded ? `Result limit of 500 exceeded. Data has been truncated.` : null;

    // Save to History File using atomic append
    const historyItem = {
      jobId,
      url: job.url,
      timestamp: new Date().toISOString(),
      itemCount: results.length,
      durationMs: duration,
      statusCode,
      enableJs: job.enableJs
    };

    fs.appendFile(HISTORY_FILE, JSON.stringify(historyItem) + '\n', 'utf8', (err) => {
      if (err) {
        console.error("Failed to append history log:", err.message);
      }
    });

    if (job.res && !job.res.writableEnded) {
      job.res.write(`event: done\ndata: ${JSON.stringify({ data: job.data, stats: job.stats, warning: job.warning })}\n\n`);
      job.res.end();
    }

  } catch (error) {
    let friendlyMessage = error.message;

    // Check specific error codes to match user mapping table
    if (error.response) {
      const status = error.response.status;
      if (status === 403) friendlyMessage = "Site blocked automated access";
      else if (status === 429) friendlyMessage = "Rate limited — try after some time";
      else friendlyMessage = `HTTP Error ${status}: ${error.response.statusText}`;
    } else if (error.code === 'ECONNABORTED' || error.message.includes('timeout')) {
      friendlyMessage = "Site took too long to respond";
    } else if (error.code === 'ERR_TLS_CERT_ALTNAME_INVALID' || error.message.includes('certificate') || error.message.includes('SSL')) {
      friendlyMessage = "SSL Certificate invalid — cannot proceed";
    } else if (error.message.includes('Private/internal URLs not allowed')) {
      friendlyMessage = "⚠️ Private/internal URLs not allowed";
    } else if (axios.isCancel(error)) {
      friendlyMessage = "Job cancelled by client disconnect";
    }

    streamLog(jobId, `❌ Scraping failed: ${friendlyMessage}`, 'error');

    job.done = true;
    job.error = friendlyMessage;

    if (job.res && !job.res.writableEnded) {
      job.res.write(`event: error\ndata: ${JSON.stringify({ error: friendlyMessage })}\n\n`);
      job.res.end();
    }
  }
}

// Start Server
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});
