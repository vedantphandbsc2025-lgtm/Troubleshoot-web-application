#  Troubleshoot

> An AI-powered problem resolution engine that aggregates real-world problems, builds deep analysis pipelines, and captures community-driven solutions — all in one place.

---

## What It Does

Troubleshoot pulls in real problems from Hacker News, lets your community post their own, and runs each one through a multi-card AI analysis engine. Contributors can join problems, post solutions, track progress through a pipeline, and everything gets rated and categorized by AI automatically.

---

## Features

###  AI Analysis (6-Card Pipeline)
Every problem can be deep-analyzed with AI, generating six interactive intelligence cards:
- **Card 1 — Problem Breakdown:** Root causes, systemic factors, executive summary
- **Card 2 — Solution Paths:** Quick fix, scalable solution, low-cost option
- **Card 3 — Execution Plan:** Step-by-step action items
- **Card 4 — Risk Analysis:** Possible failures and challenges
- **Card 5 — Who Can Help:** NGOs, developers, authorities, volunteers
- **Card 6 — Impact Projection:** Outcomes if the problem is solved

###  Problem Stream
- Aggregates problems from **Hacker News** via the Algolia API
- Supports keyword search and urgency/complexity filtering
- Real-time community-posted problems mixed into the stream

###  Community Problems
- Anyone can post a problem with title, description, category, urgency, and contact info
- On submission, AI instantly rates the problem (**quality score 1–10**), detects its **level** (Beginner → Expert), **solvability**, and **category**
- Problem posters can **delete** their own problems

###  Solutions
- Any contributor can post a solution (approach + optional step-by-step implementation)
- Every submitted solution is **auto-critiqued by AI**: strengths, weaknesses, and improvements
- Contributors can **delete** their own solutions
- Multiple solutions per problem, each independently rated

###  Progress & Contributor Tracking
- Problems move through a 5-stage pipeline: **Research → Ideas → Validation → Action → Impact**
- Personal **Ongoing Projects** page tracks every problem you've joined
- **Progress page** shows your contribution stats, solutions posted, and recent activity

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS v4, Framer Motion |
| Backend | Node.js, Express (via `tsx` dev server) |
| AI | OpenRouter API (`meta-llama/llama-3.3-70b-instruct:free`) |
| Database | Supabase (PostgreSQL) |
| Build | Vite 6 |
| Routing | React Router v7 |
| Icons | Lucide React |

---

## Getting Started

### Prerequisites
- Node.js 18+
- A [Supabase](https://supabase.com) project
- An [OpenRouter](https://openrouter.ai) API key

### 1. Clone and Install

```bash
git clone <your-repo-url>
cd troubleshoot-fixed
npm install
```

### 2. Configure Environment

Copy `.env.example` to `.env` and fill in your keys:

```bash
cp .env.example .env
```

```env
OPENROUTER_API_KEY=your_openrouter_key

VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key

NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
```

### 3. Set Up the Database

Run the full `SUPABASE_SETUP.sql` script in your **Supabase SQL Editor** (Database → SQL Editor → New Query). This creates all required tables and sets Row Level Security policies.

If you have an existing database, the script includes `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` migrations — safe to re-run.

### 4. Run the App

```bash
npm run dev
```

The app runs on [http://localhost:3000](http://localhost:3000).

---

## Database Schema

```
user_problems        — Community-posted problems (with AI rating fields)
solutions            — Solutions posted by contributors (with AI critique)
contributors         — Tracks who joined which problem
problem_stages       — Pipeline stage per problem
submissions          — Legacy insight submissions
```

### AI Fields on `user_problems`

| Column | Type | Description |
|---|---|---|
| `ai_quality_score` | int | 1–10 rating of how well-defined the problem is |
| `ai_quality_feedback` | text | One-sentence explanation of the score |
| `ai_level` | text | Beginner / Intermediate / Advanced / Expert |
| `ai_solvability` | text | Easy / Moderate / Hard / Very Hard |

---

## API Reference

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/problems` | Fetch problems (HN + community), supports `?q=` search |
| `POST` | `/api/problems/submit` | Post a new community problem (triggers AI rating) |
| `DELETE` | `/api/problems/:id` | Delete a community problem |
| `GET` | `/api/solutions/:problemId` | Get all solutions for a problem |
| `POST` | `/api/solutions` | Submit a solution (triggers AI critique) |
| `DELETE` | `/api/solutions/:id` | Delete a solution |
| `POST` | `/api/ai` | Run deep 6-card AI analysis on a problem |
| `GET` | `/api/contributors/:problemId` | Get contributors for a problem |
| `POST` | `/api/contributors` | Join a problem as a contributor |
| `GET` | `/api/stage/:problemId` | Get pipeline stage for a problem |
| `POST` | `/api/stage` | Update pipeline stage |
| `GET` | `/api/user-stats/:contributorId` | Get personal stats |
| `GET` | `/api/ongoing/:contributorId` | Get problems you've joined |
| `GET` | `/api/progress/:contributorId` | Get full progress data |
| `GET` | `/api/db-status` | Check Supabase connection |

---

## Project Structure

```
troubleshoot-fixed/
├── src/
│   ├── App.tsx          # All pages and components
│   ├── types.ts         # TypeScript interfaces
│   ├── main.tsx         # React entry point
│   └── index.css        # Global styles
├── server.ts            # Express backend + all API routes
├── SUPABASE_SETUP.sql   # Full database setup script
├── .env                 # Your secrets (not committed)
├── .env.example         # Template for environment variables
├── vite.config.ts       # Vite + Tailwind config
└── package.json
```

---

## Pages

| Route | Page | Description |
|---|---|---|
| `/` | Problem Stream | Browse, search, and filter all problems |
| `/problem/:id` | Problem Detail | Deep AI analysis, solutions, contributors, pipeline |
| `/ongoing` | Ongoing Projects | Problems you've joined |
| `/progress` | My Progress | Your personal contribution dashboard |

---

## Notes

- **Contributor identity** is stored in `localStorage` — no auth required. Each browser gets a unique anonymous ID.
- The AI model used is `meta-llama/llama-3.3-70b-instruct:free` via OpenRouter (free tier). You can swap the model string in `server.ts` → `callOpenRouter()`.
- The Hacker News integration uses the public [Algolia HN Search API](https://hn.algolia.com/api) — no key needed.
- All AI calls fail gracefully; the app is fully usable without a valid OpenRouter key, just without AI features.
