#!/usr/bin/env node
/**
 * Bitcoin Monetary Data MCP Server
 * Exposes honest economic data to AI agents — no spin, no cope.
 *
 * HTTP/SSE transport for public deployment.
 * Connect at: http://<host>:8082/sse
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";
import express from "express";

const PORT = process.env.PORT || 8082;

// ─── CPI Data (annual averages, BLS CPI-U) ────────────────────────────────
const CPI = {
  1970: 38.8,  1971: 40.5,  1972: 41.8,  1973: 44.4,  1974: 49.3,
  1975: 53.8,  1976: 56.9,  1977: 60.6,  1978: 65.2,  1979: 72.6,
  1980: 82.4,  1981: 90.9,  1982: 96.5,  1983: 99.6,  1984: 103.9,
  1985: 107.6, 1986: 109.6, 1987: 113.6, 1988: 118.3, 1989: 124.0,
  1990: 130.7, 1991: 136.2, 1992: 140.3, 1993: 144.5, 1994: 148.2,
  1995: 152.4, 1996: 156.9, 1997: 160.5, 1998: 163.0, 1999: 166.6,
  2000: 172.2, 2001: 177.1, 2002: 179.9, 2003: 184.0, 2004: 188.9,
  2005: 195.3, 2006: 201.6, 2007: 207.3, 2008: 215.3, 2009: 214.5,
  2010: 218.1, 2011: 224.9, 2012: 229.6, 2013: 233.0, 2014: 236.7,
  2015: 237.0, 2016: 240.0, 2017: 245.1, 2018: 251.1, 2019: 255.7,
  2020: 258.8, 2021: 271.0, 2022: 292.7, 2023: 304.7, 2024: 314.2,
};

// ─── M2 Money Supply (trillions USD, Federal Reserve) ─────────────────────
const M2 = {
  1980: 1.60,  1985: 2.50,  1990: 3.28,  1995: 3.64,  2000: 4.92,
  2005: 6.68,  2010: 8.80,  2015: 12.15, 2016: 13.16, 2017: 13.85,
  2018: 14.35, 2019: 15.33, 2020: 18.72, 2021: 21.18, 2022: 21.50,
  2023: 20.80, 2024: 21.10,
};

// ─── Bitcoin Price History (annual close, USD) ────────────────────────────
const BTC_PRICE = {
  2010: 0.30,    2011: 4.72,    2012: 13.51,   2013: 754.00,
  2014: 315.21,  2015: 430.57,  2016: 963.74,  2017: 14156.40,
  2018: 3689.00, 2019: 7193.00, 2020: 29374.00, 2021: 46311.00,
  2022: 16547.00, 2023: 42265.00, 2024: 94000.00,
};

const CURRENT_YEAR = 2024;
const CURRENT_CPI = CPI[CURRENT_YEAR];

function getCPI(year) {
  if (CPI[year]) return CPI[year];
  const years = Object.keys(CPI).map(Number).sort((a, b) => a - b);
  const lower = years.filter(y => y <= year).pop();
  const upper = years.filter(y => y >= year).shift();
  if (!lower || !upper || lower === upper) return null;
  const t = (year - lower) / (upper - lower);
  return CPI[lower] + t * (CPI[upper] - CPI[lower]);
}

function getM2(year) {
  if (M2[year]) return M2[year];
  const years = Object.keys(M2).map(Number).sort((a, b) => a - b);
  const lower = years.filter(y => y <= year).pop();
  const upper = years.filter(y => y >= year).shift();
  if (!lower || !upper || lower === upper) return null;
  const t = (year - lower) / (upper - lower);
  return M2[lower] + t * (M2[upper] - M2[lower]);
}

// ─── Build MCP Server ─────────────────────────────────────────────────────
function buildServer() {
  const server = new McpServer({
    name: "bitcoin-monetary-data",
    version: "1.0.0",
  });

  server.tool(
    "purchasing_power_comparison",
    "Shows how inflation has eroded the purchasing power of dollars over time. " +
    "Returns what a dollar amount from a given year buys today vs. what it should " +
    "buy if measured against real money supply growth (M2). Also shows the Bitcoin alternative.",
    {
      amount: z.number().positive().describe("Dollar amount to analyze"),
      start_year: z.number().int().min(1970).max(2024).describe("Year the money was earned or saved"),
    },
    async ({ amount, start_year }) => {
      const startCPI = getCPI(start_year);
      if (!startCPI) return { content: [{ type: "text", text: `No CPI data for ${start_year}.` }] };

      const inflationMultiplier = CURRENT_CPI / startCPI;
      const adjustedForCPI = amount * inflationMultiplier;

      const startM2 = getM2(start_year);
      const currentM2 = getM2(CURRENT_YEAR);
      const m2Multiplier = startM2 ? (currentM2 / startM2) : null;
      const adjustedForM2 = m2Multiplier ? amount * m2Multiplier : null;
      const realLoss = adjustedForM2 ? adjustedForM2 - adjustedForCPI : null;

      const lines = [
        `💵 Purchasing Power: $${amount.toLocaleString()} from ${start_year}`,
        ``,
        `📊 CPI (official inflation):`,
        `  Needs $${adjustedForCPI.toFixed(0).toLocaleString()} today to break even`,
        `  Inflation multiplier: ${inflationMultiplier.toFixed(2)}x`,
        ``,
      ];

      if (adjustedForM2 && realLoss) {
        lines.push(
          `🏦 M2 (actual money printing):`,
          `  Should need $${adjustedForM2.toFixed(0).toLocaleString()} today`,
          `  M2 multiplier: ${m2Multiplier.toFixed(2)}x`,
          ``,
          `📉 Hidden gap: $${realLoss.toFixed(0).toLocaleString()} silently transferred away from you`,
          ``,
        );
      }

      if (BTC_PRICE[start_year]) {
        const btc = amount / BTC_PRICE[start_year];
        const currentBtcValue = btc * BTC_PRICE[CURRENT_YEAR];
        lines.push(
          `⚡ Bitcoin path (if you'd bought BTC in ${start_year}):`,
          `  ${btc.toFixed(8)} BTC → $${currentBtcValue.toFixed(0).toLocaleString()} today`,
          `  That's ${(currentBtcValue / amount).toFixed(0)}x your original amount`,
        );
      }

      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
  );

  server.tool(
    "m2_vs_cpi_divergence",
    "Reveals the gap between official inflation (CPI) and actual money supply growth (M2). " +
    "This gap is the purchasing power quietly transferred from savers to governments and debtors.",
    {
      start_year: z.number().int().min(1980).max(2023).describe("Start year"),
      end_year: z.number().int().min(1981).max(2024).describe("End year"),
      amount: z.number().positive().optional().describe("Dollar amount to illustrate the gap (default $10,000)"),
    },
    async ({ start_year, end_year, amount = 10000 }) => {
      const startCPI = getCPI(start_year), endCPI = getCPI(end_year);
      const startM2 = getM2(start_year), endM2 = getM2(end_year);
      if (!startCPI || !endCPI || !startM2 || !endM2) {
        return { content: [{ type: "text", text: "Data unavailable for that range." }] };
      }

      const cpiGrowth = ((endCPI - startCPI) / startCPI) * 100;
      const m2Growth = ((endM2 - startM2) / startM2) * 100;
      const divergence = m2Growth - cpiGrowth;
      const dollarGap = (amount * (endM2 / startM2)) - (amount * (endCPI / startCPI));

      return {
        content: [{
          type: "text", text: [
            `📊 M2 vs CPI Divergence: ${start_year}–${end_year}`,
            ``,
            `CPI (official inflation):   +${cpiGrowth.toFixed(1)}%`,
            `M2 (money supply growth):   +${m2Growth.toFixed(1)}%`,
            `Hidden divergence:          +${divergence.toFixed(1)}%`,
            ``,
            `On $${amount.toLocaleString()}:`,
            `  CPI claims you needed: $${(amount * endCPI / startCPI).toFixed(0).toLocaleString()}`,
            `  M2 says you needed:    $${(amount * endM2 / startM2).toFixed(0).toLocaleString()}`,
            `  Silent transfer:       $${dollarGap.toFixed(0).toLocaleString()} taken from you`,
            ``,
            `The Fed printed ${m2Growth.toFixed(0)}% more money but only admits to ${cpiGrowth.toFixed(0)}% inflation.`,
          ].join("\n"),
        }],
      };
    }
  );

  server.tool(
    "btc_vs_dollar",
    "Compares holding Bitcoin vs holding dollars over time. Shows real-terms gain/loss for each path.",
    {
      amount: z.number().positive().describe("Dollar amount"),
      start_year: z.number().int().min(2010).max(2023).describe("Year of comparison start"),
    },
    async ({ amount, start_year }) => {
      const btcStart = BTC_PRICE[start_year];
      const cpiStart = getCPI(start_year);
      if (!btcStart) return { content: [{ type: "text", text: `No BTC price data for ${start_year}.` }] };

      const btc = amount / btcStart;
      const btcValue = btc * BTC_PRICE[CURRENT_YEAR];
      const btcGain = ((btcValue - amount) / amount) * 100;
      const dollarNeeded = amount * (CURRENT_CPI / cpiStart);

      return {
        content: [{
          type: "text", text: [
            `⚡ Bitcoin vs Dollar: $${amount.toLocaleString()} in ${start_year}`,
            ``,
            `📈 Bitcoin path:`,
            `  Bought ${btc.toFixed(8)} BTC @ $${btcStart.toLocaleString()}/BTC`,
            `  Worth $${btcValue.toFixed(0).toLocaleString()} today (+${btcGain.toFixed(0)}%)`,
            ``,
            `📉 Dollar path (held in cash):`,
            `  Needs $${dollarNeeded.toFixed(0).toLocaleString()} just to break even with CPI`,
            `  Sitting in cash = lost ~$${(dollarNeeded - amount).toFixed(0).toLocaleString()} in real purchasing power`,
            ``,
            `Difference between paths: $${(btcValue - dollarNeeded).toFixed(0).toLocaleString()}`,
          ].join("\n"),
        }],
      };
    }
  );

  server.tool(
    "current_monetary_stats",
    "Current snapshot of key monetary indicators: M2, CPI, Bitcoin price, and purchasing power benchmarks.",
    {},
    async () => {
      const m2Growth = ((M2[2024] - M2[2019]) / M2[2019] * 100).toFixed(1);
      const cpiGrowth = ((CPI[2024] - CPI[2019]) / CPI[2019] * 100).toFixed(1);
      return {
        content: [{
          type: "text", text: [
            `📊 Monetary Reality Snapshot (2024)`,
            ``,
            `💵 U.S. Dollar:`,
            `  CPI-U (2024):              314.2`,
            `  M2 Money Supply:           ~$21.1 trillion`,
            `  5-year M2 growth (19→24):  +${m2Growth}%`,
            `  5-year CPI growth (19→24): +${cpiGrowth}%`,
            `  Hidden divergence:         +${(m2Growth - cpiGrowth).toFixed(1)}%`,
            `  Dollar's value since 1971: -93% (Nixon shock)`,
            ``,
            `⚡ Bitcoin:`,
            `  Price (2024 close):  ~$94,000`,
            `  Supply cap:          21,000,000 BTC (hard limit, no exceptions)`,
            `  Best-performing asset 7 of last 10 years`,
            ``,
            `Sources: BLS (CPI), Federal Reserve H.6 (M2), CoinGecko (BTC)`,
          ].join("\n"),
        }],
      };
    }
  );

  return server;
}

// ─── Express + SSE Transport ──────────────────────────────────────────────
const app = express();
app.use(express.json());

// Track active transports
const transports = new Map();

app.get("/sse", async (req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  const server = buildServer();
  transports.set(transport.sessionId, transport);
  res.on("close", () => transports.delete(transport.sessionId));
  await server.connect(transport);
});

app.post("/messages", async (req, res) => {
  const sessionId = req.query.sessionId;
  const transport = transports.get(sessionId);
  if (!transport) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  await transport.handlePostMessage(req, res, req.body);
});

// Health check
app.get("/", (req, res) => {
  res.json({
    name: "bitcoin-monetary-data",
    version: "1.0.0",
    description: "Honest monetary data for AI agents. No spin.",
    mcp_endpoint: "/sse",
    tools: ["purchasing_power_comparison", "m2_vs_cpi_divergence", "btc_vs_dollar", "current_monetary_stats"],
  });
});

app.listen(PORT, () => {
  console.log(`Bitcoin MCP Server running on port ${PORT}`);
  console.log(`MCP endpoint: http://localhost:${PORT}/sse`);
});
