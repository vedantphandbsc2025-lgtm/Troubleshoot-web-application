import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import dotenv from "dotenv";

dotenv.config();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function supabaseHeaders() {
  return {
    "apikey": SUPABASE_KEY,
    "Authorization": `Bearer ${SUPABASE_KEY}`,
    "Content-Type": "application/json",
    "Prefer": "return=representation"
  };
}

async function supabaseGet(table: string, query: string = "") {
  const url = `${SUPABASE_URL}/rest/v1/${table}${query}`;
  const res = await fetch(url, { headers: supabaseHeaders() });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (err.code === '42P01') throw new Error(`TABLE_NOT_FOUND:${table}`);
    throw new Error(err.message || `Supabase GET ${table} failed`);
  }
  return res.json();
}

async function supabasePost(table: string, body: object) {
  const url = `${SUPABASE_URL}/rest/v1/${table}`;
  const res = await fetch(url, {
    method: "POST",
    headers: supabaseHeaders(),
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (err.code === '42P01') throw new Error(`TABLE_NOT_FOUND:${table}`);
    throw new Error(err.message || `Supabase POST ${table} failed`);
  }
  return res.json();
}

async function supabasePatch(table: string, query: string, body: object) {
  const url = `${SUPABASE_URL}/rest/v1/${table}${query}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: supabaseHeaders(),
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Supabase PATCH ${table} failed`);
  }
  return res.json();
}

async function supabaseDelete(table: string, query: string) {
  const url = `${SUPABASE_URL}/rest/v1/${table}${query}`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: supabaseHeaders()
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Supabase DELETE ${table} failed`);
  }
  return true;
}

async function fetchPageDescription(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; TroubleshootBot/1.0)", "Accept": "text/html" },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) return "";
    const html = await res.text();
    const metaDesc = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{10,500})["']/i)?.[1]
      || html.match(/<meta[^>]+content=["']([^"']{10,500})["'][^>]+name=["']description["']/i)?.[1];
    if (metaDesc) return metaDesc.trim();
    const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{10,500})["']/i)?.[1]
      || html.match(/<meta[^>]+content=["']([^"']{10,500})["'][^>]+property=["']og:description["']/i)?.[1];
    if (ogDesc) return ogDesc.trim();
    const pText = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .match(/<p[^>]*>([^<]{40,400})<\/p>/i)?.[1];
    if (pText) return pText.trim();
    return "";
  } catch { return ""; }
}

async function callOpenRouter(apiKey: string, systemPrompt: string, userPrompt: string) {
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "Troubleshoot App"
    },
    body: JSON.stringify({
      model: "meta-llama/llama-3.3-70b-instruct:free",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    })
  });

  let data: any;
  const rawText = await response.text();
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`OpenRouter returned non-JSON response (status ${response.status})`);
  }

  if (!response.ok) {
    const msg = data?.error?.message || data?.message || `OpenRouter API error (status ${response.status})`;
    throw new Error(msg);
  }
  if (!data.choices?.length) throw new Error("AI returned no response");

  let content = data.choices[0].message.content;
  if (typeof content === "string") {
    content = content.replace(/```json\n?|```/g, "").trim();
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) content = jsonMatch[0];
  }
  try {
    return typeof content === "string" ? JSON.parse(content) : content;
  } catch {
    throw new Error("AI response could not be parsed as JSON. Please try again.");
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;
  app.use(express.json());

  // ── GET /api/db-status ─────────────────────────────────────────────────────
  app.get("/api/db-status", async (_req, res) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      return res.json({ connected: false, error: "Supabase credentials not configured" });
    }
    try {
      await supabaseGet("user_problems", "?limit=1");
      res.json({ connected: true });
    } catch (err: any) {
      res.json({ connected: false, error: err.message });
    }
  });

  // Level-to-query mapping (server-side)
  const LEVEL_SUFFIXES: Record<string, string> = {
    beginner: "simple everyday community local basic tips",
    easy: "solution problem guide help improve fix",
    moderate: "challenge complex policy system infrastructure reform",
    master: "global crisis systemic geopolitical catastrophic deep structural",
  };

  // ── GET /api/problems ──────────────────────────────────────────────────────
  app.get("/api/problems", async (req, res) => {
    try {
      const q = req.query.q as string | undefined;
      const level = req.query.level as string | undefined;
      // Build effective search query combining user query + level keywords
      let effectiveQ = q;
      if (level && LEVEL_SUFFIXES[level]) {
        effectiveQ = q ? `${q} ${LEVEL_SUFFIXES[level]}` : LEVEL_SUFFIXES[level];
      }
      const redditUrl = effectiveQ
        ? `https://www.reddit.com/search.json?q=${encodeURIComponent(effectiveQ)}&limit=10&sort=relevance`
        : "https://www.reddit.com/r/worldnews.json?limit=10";

      const redditPromise = fetch(redditUrl, {
        headers: { "User-Agent": "TroubleshootApp/1.0.0 (by /u/anonymous)" },
        signal: AbortSignal.timeout(8000)
      }).then(async r => {
        if (!r.ok) return [];
        const data = await r.json();
        return Promise.all((data.data?.children || []).map(async (child: any) => {
          const postUrl = child.data.url?.startsWith('http') ? child.data.url : `https://reddit.com${child.data.permalink}`;
          let description = child.data.selftext?.trim();
          if (!description || description.length < 30) description = await fetchPageDescription(postUrl);
          if (!description || description.length < 10) description = child.data.title;
          return { id: `reddit-${child.data.id}`, title: child.data.title, description, source: "Reddit", url: postUrl, tags: q ? [q.toString()] : ["news"] };
        }));
      }).catch(() => []);

      const searchQuery = effectiveQ || "technology problem";
      const hnPromise = fetch(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(searchQuery)}&tags=story&hitsPerPage=10`, {
        signal: AbortSignal.timeout(8000)
      }).then(async r => {
        if (!r.ok) return [];
        const data = await r.json();
        return Promise.all((data.hits || []).map(async (hit: any) => {
          const postUrl = hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`;
          let description = hit.story_text?.replace(/<[^>]+>/g, '').trim();
          if (!description || description.length < 30) description = await fetchPageDescription(postUrl);
          if (!description || description.length < 10) description = hit.title;
          return { id: `hn-${hit.objectID}`, title: hit.title, description, source: "Hacker News", url: postUrl, tags: [searchQuery] };
        }));
      }).catch(() => []);

      // Also fetch user-submitted problems
      let userProblems: any[] = [];
      if (SUPABASE_URL && SUPABASE_KEY) {
        try {
          const data = await supabaseGet("user_problems", "?order=created_at.desc&limit=20");
          userProblems = (Array.isArray(data) ? data : []).map((p: any) => ({
            id: `user-${p.id}`,
            title: p.title,
            description: p.description,
            source: "Community",
            url: "",
            tags: p.category ? [p.category] : ["community"],
            category: p.category,
            urgency: p.urgency,
            contact_info: p.contact_info,
            created_at: p.created_at,
            is_user_submitted: true
          }));
        } catch { /* table may not exist yet */ }
      }

      const [redditProblems, hnProblems] = await Promise.all([redditPromise, hnPromise]);
      const combined = [...userProblems, ...redditProblems, ...hnProblems].filter(p => p.title);
      res.json(combined);
    } catch (error: any) {
      console.error("Error fetching problems:", error);
      res.status(500).json({ error: "Failed to fetch problems" });
    }
  });

  // ── POST /api/problems/submit ──────────────────────────────────────────────
  app.post("/api/problems/submit", async (req, res) => {
    const { title, description, category, urgency, contact_info } = req.body;
    if (!title || !description) return res.status(400).json({ error: "title and description are required" });
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "Supabase not configured" });
    // AI rating + level + category detection
    const apiKey = process.env.OPENROUTER_API_KEY;
    let aiMeta: any = null;
    if (apiKey) {
      try {
        aiMeta = await callOpenRouter(
          apiKey,
          `You are a problem quality analyst. Return ONLY valid JSON. No markdown, no extra text.`,
          `Analyze this problem and return ONLY a JSON object:
{
  "quality_score": <integer 1-10, how well-defined and impactful this problem is>,
  "quality_feedback": "<one sentence on why this score>",
  "level": "<Beginner|Intermediate|Advanced|Expert - complexity level to solve this>",
  "detected_category": "<best category: Technology|Healthcare|Environment|Society|Economy|Education|Infrastructure|Security|Other>",
  "solvability": "<Easy|Moderate|Hard|Very Hard>"
}

Problem Title: ${title}
Problem Description: ${description}`
        );
      } catch { aiMeta = null; }
    }

    try {
      const data = await supabasePost("user_problems", {
        title, description,
        category: category || aiMeta?.detected_category || null,
        urgency: urgency || 5,
        contact_info: contact_info || null,
        ai_quality_score: aiMeta?.quality_score ?? null,
        ai_quality_feedback: aiMeta?.quality_feedback ?? null,
        ai_level: aiMeta?.level ?? null,
        ai_solvability: aiMeta?.solvability ?? null,
        created_at: new Date().toISOString()
      });
      res.json({ success: true, data, aiMeta });
    } catch (err: any) {
      if (err.message?.startsWith("TABLE_NOT_FOUND")) {
        return res.status(500).json({ error: "Run SQL: CREATE TABLE user_problems (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, title text NOT NULL, description text NOT NULL, category text, urgency int DEFAULT 5, contact_info text, ai_quality_score int, ai_quality_feedback text, ai_level text, ai_solvability text, created_at timestamptz DEFAULT now());" });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ── DELETE /api/problems/:id ───────────────────────────────────────────────
  app.delete("/api/problems/:id", async (req, res) => {
    const { id } = req.params;
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "Supabase not configured" });
    try {
      await supabaseDelete("user_problems", `?id=eq.${encodeURIComponent(id)}`);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── DELETE /api/solutions/:id ──────────────────────────────────────────────
  app.delete("/api/solutions/:id", async (req, res) => {
    const { id } = req.params;
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "Supabase not configured" });
    try {
      await supabaseDelete("solutions", `?id=eq.${encodeURIComponent(id)}`);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── GET /api/solutions/:problemId ──────────────────────────────────────────
  app.get("/api/solutions/:problemId", async (req, res) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.json([]);
    try {
      const data = await supabaseGet("solutions", `?problem_id=eq.${encodeURIComponent(req.params.problemId)}&order=created_at.asc`);
      res.json(Array.isArray(data) ? data : []);
    } catch { res.json([]); }
  });

  // ── POST /api/solutions ───────────────────────────────────────────────────
  app.post("/api/solutions", async (req, res) => {
    const { problem_id, approach, steps, contributor_id } = req.body;
    if (!problem_id || !approach) return res.status(400).json({ error: "problem_id and approach are required" });
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "Supabase not configured" });

    const apiKey = process.env.OPENROUTER_API_KEY;
    let critique = null;
    if (apiKey) {
      try {
        critique = await callOpenRouter(
          apiKey,
          `You are a critical analyst. Return ONLY valid JSON. No markdown, no extra text.`,
          `Critique this solution for the following problem. Return ONLY a JSON object:
{
  "strengths": ["strength 1", "strength 2"],
  "weaknesses": ["weakness 1", "weakness 2"],
  "improvements": ["improvement 1", "improvement 2"]
}

Solution approach: ${approach}
Steps: ${steps || "Not specified"}`
        );
      } catch (e) { critique = null; }
    }

    try {
      const data = await supabasePost("solutions", {
        problem_id,
        approach,
        steps: steps || null,
        contributor_id: contributor_id || "anonymous",
        critique: critique ? JSON.stringify(critique) : null,
        created_at: new Date().toISOString()
      });
      res.json({ success: true, data });
    } catch (err: any) {
      if (err.message?.startsWith("TABLE_NOT_FOUND")) {
        return res.status(500).json({ error: "Run SQL: CREATE TABLE solutions (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, problem_id text NOT NULL, approach text NOT NULL, steps text, contributor_id text, critique text, created_at timestamptz DEFAULT now());" });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ── GET /api/contributors/:problemId ──────────────────────────────────────
  app.get("/api/contributors/:problemId", async (req, res) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.json([]);
    try {
      const data = await supabaseGet("contributors", `?problem_id=eq.${encodeURIComponent(req.params.problemId)}&order=joined_at.asc`);
      res.json(Array.isArray(data) ? data : []);
    } catch { res.json([]); }
  });

  // ── POST /api/contributors ────────────────────────────────────────────────
  app.post("/api/contributors", async (req, res) => {
    const { problem_id, contributor_id } = req.body;
    if (!problem_id || !contributor_id) return res.status(400).json({ error: "problem_id and contributor_id required" });
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "Supabase not configured" });
    try {
      // Check if already a contributor
      const existing = await supabaseGet("contributors", `?problem_id=eq.${encodeURIComponent(problem_id)}&contributor_id=eq.${encodeURIComponent(contributor_id)}`);
      if (Array.isArray(existing) && existing.length > 0) return res.json({ success: true, alreadyJoined: true });
      const data = await supabasePost("contributors", {
        problem_id,
        contributor_id,
        joined_at: new Date().toISOString()
      });
      res.json({ success: true, data });
    } catch (err: any) {
      if (err.message?.startsWith("TABLE_NOT_FOUND")) {
        return res.status(500).json({ error: "Run SQL: CREATE TABLE contributors (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, problem_id text NOT NULL, contributor_id text NOT NULL, joined_at timestamptz DEFAULT now());" });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ── GET /api/stage/:problemId ─────────────────────────────────────────────
  app.get("/api/stage/:problemId", async (req, res) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.json({ stage: "Research" });
    try {
      const data = await supabaseGet("problem_stages", `?problem_id=eq.${encodeURIComponent(req.params.problemId)}&limit=1`);
      if (Array.isArray(data) && data.length > 0) return res.json(data[0]);
      res.json({ problem_id: req.params.problemId, stage: "Research" });
    } catch { res.json({ stage: "Research" }); }
  });

  // ── POST /api/stage ───────────────────────────────────────────────────────
  app.post("/api/stage", async (req, res) => {
    const { problem_id, stage } = req.body;
    if (!problem_id || !stage) return res.status(400).json({ error: "problem_id and stage required" });
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "Supabase not configured" });
    try {
      const existing = await supabaseGet("problem_stages", `?problem_id=eq.${encodeURIComponent(problem_id)}&limit=1`);
      let data;
      if (Array.isArray(existing) && existing.length > 0) {
        data = await supabasePatch("problem_stages", `?problem_id=eq.${encodeURIComponent(problem_id)}`, { stage, updated_at: new Date().toISOString() });
      } else {
        data = await supabasePost("problem_stages", { problem_id, stage, updated_at: new Date().toISOString() });
      }
      res.json({ success: true, data });
    } catch (err: any) {
      if (err.message?.startsWith("TABLE_NOT_FOUND")) {
        return res.status(500).json({ error: "Run SQL: CREATE TABLE problem_stages (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, problem_id text UNIQUE NOT NULL, stage text DEFAULT 'Research', updated_at timestamptz DEFAULT now());" });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ── GET /api/user-stats/:contributorId ────────────────────────────────────
  app.get("/api/user-stats/:contributorId", async (req, res) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.json({ solutions_count: 0 });
    try {
      const data = await supabaseGet("solutions", `?contributor_id=eq.${encodeURIComponent(req.params.contributorId)}`);
      res.json({ solutions_count: Array.isArray(data) ? data.length : 0 });
    } catch { res.json({ solutions_count: 0 }); }
  });

  // ── POST /api/ai ──────────────────────────────────────────────────────────
  app.post("/api/ai", async (req, res) => {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: "Text is required" });
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) return res.status(500).json({ error: "OPENROUTER_API_KEY is not configured on the server. Please set it in your .env file." });

    try {
      const parsed = await callOpenRouter(
        apiKey,
        `You are an elite systems analyst. Your responses MUST be a single valid JSON object. No markdown, no code blocks, no extra text.`,
        `Perform a DEEP analysis of the following problem. Return ONLY a valid JSON object:

{
  "summary": "2-3 sentence executive summary",
  "severity": "Critical|High|Medium|Low",
  "domain": "Technology|Healthcare|Society|Economy|Environment|Security|Other",
  "causes": ["Root cause 1", "Root cause 2", "Root cause 3", "Root cause 4"],
  "systemicFactors": ["Systemic factor 1", "Systemic factor 2", "Systemic factor 3"],
  "solutions": ["Solution 1", "Solution 2", "Solution 3"],
  "steps": ["Step 1", "Step 2", "Step 3", "Step 4"],
  "solutionPaths": {
    "quickFix": "Immediate action that can be done in 24-48 hours",
    "scalableSolution": "Long-term systemic solution that scales",
    "lowCostOption": "Budget-friendly approach with minimal resources"
  },
  "riskAnalysis": {
    "possibleFailures": ["Failure risk 1", "Failure risk 2", "Failure risk 3"],
    "challenges": ["Challenge 1", "Challenge 2", "Challenge 3"]
  },
  "whoCanHelp": {
    "ngos": ["NGO type 1", "NGO type 2"],
    "developers": ["Developer role 1", "Developer role 2"],
    "localAuthorities": ["Authority 1", "Authority 2"],
    "volunteers": ["Volunteer role 1", "Volunteer role 2"]
  },
  "impactProjection": "Detailed description of positive outcomes if this problem is solved",
  "thinkingFlow": [
    {"phase": "Observe", "question": "What exactly is happening?", "insight": "Specific observation"},
    {"phase": "Orient", "question": "What frameworks apply?", "insight": "Key framework"},
    {"phase": "Decide", "question": "Key decision points?", "insight": "Critical decision"},
    {"phase": "Act", "question": "Highest-leverage action?", "insight": "Most impactful action"}
  ],
  "insights": [
    {"title": "Hidden Pattern", "body": "Non-obvious pattern at play"},
    {"title": "Second-Order Effects", "body": "Downstream consequences"},
    {"title": "Counterintuitive Angle", "body": "Challenges conventional thinking"},
    {"title": "Opportunity", "body": "Silver lining within this problem"}
  ],
  "stakeholders": ["Stakeholder 1", "Stakeholder 2", "Stakeholder 3"],
  "metrics": ["Metric 1", "Metric 2", "Metric 3"],
  "timeToResolve": "Estimated realistic time"
}

Problem Title: ${text.split('\n')[0]}
Problem Description: ${text.split('\n').slice(1).join('\n')}`
      );

      const validated = {
        summary: parsed.summary || "No summary available.",
        severity: parsed.severity || "Medium",
        domain: parsed.domain || "Other",
        causes: Array.isArray(parsed.causes) ? parsed.causes : [],
        systemicFactors: Array.isArray(parsed.systemicFactors) ? parsed.systemicFactors : [],
        solutions: Array.isArray(parsed.solutions) ? parsed.solutions : [],
        steps: Array.isArray(parsed.steps) ? parsed.steps : [],
        solutionPaths: parsed.solutionPaths || null,
        riskAnalysis: parsed.riskAnalysis || null,
        whoCanHelp: parsed.whoCanHelp || null,
        impactProjection: parsed.impactProjection || null,
        thinkingFlow: Array.isArray(parsed.thinkingFlow) ? parsed.thinkingFlow : [],
        insights: Array.isArray(parsed.insights) ? parsed.insights : [],
        stakeholders: Array.isArray(parsed.stakeholders) ? parsed.stakeholders : [],
        metrics: Array.isArray(parsed.metrics) ? parsed.metrics : [],
        timeToResolve: parsed.timeToResolve || "Unknown"
      };
      res.json(validated);
    } catch (error: any) {
      console.error("Error calling AI:", error);
      res.status(500).json({ error: "AI guidance failed: " + error.message });
    }
  });

  // ── POST /api/submit (legacy insight submission) ───────────────────────────
  app.post("/api/submit", async (req, res) => {
    const { problem_id, content, problem_title, problem_source } = req.body;
    if (!problem_id || !content) return res.status(400).json({ error: "problem_id and content are required" });
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.status(500).json({ error: "Supabase not configured on server." });
    try {
      const data = await supabasePost("submissions", {
        problem_id, content,
        problem_title: problem_title || "",
        problem_source: problem_source || "",
        created_at: new Date().toISOString()
      });
      res.json({ success: true, data });
    } catch (err: any) {
      if (err.message?.startsWith("TABLE_NOT_FOUND")) {
        return res.status(500).json({ error: "Submissions table not found. Please create it in Supabase." });
      }
      res.status(500).json({ error: err.message });
    }
  });

  // ── GET /api/ongoing/:contributorId ──────────────────────────────────────────
  // Returns all problems the user has joined as a contributor
  app.get("/api/ongoing/:contributorId", async (req, res) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.json([]);
    try {
      const rows = await supabaseGet(
        "contributors",
        `?contributor_id=eq.${encodeURIComponent(req.params.contributorId)}&order=joined_at.desc`
      );
      const entries = Array.isArray(rows) ? rows : [];
      // For each joined problem, also fetch the current stage
      const enriched = await Promise.all(
        entries.map(async (c: any) => {
          let stage = "Research";
          try {
            const stageData = await supabaseGet("problem_stages", `?problem_id=eq.${encodeURIComponent(c.problem_id)}&limit=1`);
            if (Array.isArray(stageData) && stageData.length > 0) stage = stageData[0].stage;
          } catch { /* ignore */ }
          return { ...c, stage };
        })
      );
      res.json(enriched);
    } catch (err: any) {
      if (err.message?.startsWith("TABLE_NOT_FOUND")) return res.json([]);
      res.json([]);
    }
  });

  // ── GET /api/progress/:contributorId ─────────────────────────────────────────
  // Returns solution count, contribution history, and stage breakdown per problem
  app.get("/api/progress/:contributorId", async (req, res) => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return res.json({ solutions: [], contributions: [], stageBreakdown: {} });
    try {
      const [solutionsRaw, contributionsRaw] = await Promise.all([
        supabaseGet("solutions", `?contributor_id=eq.${encodeURIComponent(req.params.contributorId)}&order=created_at.desc`).catch(() => []),
        supabaseGet("contributors", `?contributor_id=eq.${encodeURIComponent(req.params.contributorId)}&order=joined_at.desc`).catch(() => [])
      ]);

      const solutions = Array.isArray(solutionsRaw) ? solutionsRaw : [];
      const contributions = Array.isArray(contributionsRaw) ? contributionsRaw : [];

      // Fetch stage for each contributed problem
      const stageBreakdown: Record<string, string> = {};
      await Promise.all(
        contributions.map(async (c: any) => {
          try {
            const stageData = await supabaseGet("problem_stages", `?problem_id=eq.${encodeURIComponent(c.problem_id)}&limit=1`);
            if (Array.isArray(stageData) && stageData.length > 0) {
              stageBreakdown[c.problem_id] = stageData[0].stage;
            } else {
              stageBreakdown[c.problem_id] = "Research";
            }
          } catch { stageBreakdown[c.problem_id] = "Research"; }
        })
      );

      res.json({
        solutions_count: solutions.length,
        contributions_count: contributions.length,
        solutions,
        contributions,
        stageBreakdown
      });
    } catch (err: any) {
      res.json({ solutions: [], contributions: [], stageBreakdown: {}, solutions_count: 0, contributions_count: 0 });
    }
  });

  // Vite middleware
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: "spa" });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, _res_) => { _res_.sendFile(path.join(distPath, "index.html")); });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`\n✅ Troubleshoot app running at http://localhost:${PORT}\n`);
  });
}

startServer();
