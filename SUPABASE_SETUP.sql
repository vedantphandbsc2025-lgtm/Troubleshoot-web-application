-- ============================================================
-- Troubleshoot App – Supabase Setup SQL
-- Run this ENTIRE script in your Supabase SQL Editor
-- Make sure you are in the "public" schema (default)
-- ============================================================

-- 1. User-submitted problems
CREATE TABLE IF NOT EXISTS public.user_problems (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  title text NOT NULL,
  description text NOT NULL,
  category text,
  urgency int DEFAULT 5,
  contact_info text,
  ai_quality_score int,
  ai_quality_feedback text,
  ai_level text,
  ai_solvability text,
  created_at timestamptz DEFAULT now()
);

-- Add AI columns if table already exists (migration)
ALTER TABLE public.user_problems ADD COLUMN IF NOT EXISTS ai_quality_score int;
ALTER TABLE public.user_problems ADD COLUMN IF NOT EXISTS ai_quality_feedback text;
ALTER TABLE public.user_problems ADD COLUMN IF NOT EXISTS ai_level text;
ALTER TABLE public.user_problems ADD COLUMN IF NOT EXISTS ai_solvability text;

-- 2. Solutions (replaces comments)
CREATE TABLE IF NOT EXISTS public.solutions (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  problem_id text NOT NULL,
  approach text NOT NULL,
  steps text,
  contributor_id text,
  critique text,  -- JSON string of AI critique
  created_at timestamptz DEFAULT now()
);

-- 3. Contributors / "Work on This"
CREATE TABLE IF NOT EXISTS public.contributors (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  problem_id text NOT NULL,
  contributor_id text NOT NULL,
  joined_at timestamptz DEFAULT now(),
  UNIQUE(problem_id, contributor_id)
);

-- 4. Problem pipeline stages
CREATE TABLE IF NOT EXISTS public.problem_stages (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  problem_id text UNIQUE NOT NULL,
  stage text DEFAULT 'Research',
  updated_at timestamptz DEFAULT now()
);

-- 5. Legacy submissions (kept for backward compat)
CREATE TABLE IF NOT EXISTS public.submissions (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  problem_id text,
  problem_title text,
  problem_source text,
  content text,
  created_at timestamptz DEFAULT now()
);

-- Enable Row Level Security
ALTER TABLE public.user_problems ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.solutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contributors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.problem_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist (to avoid conflicts on re-run)
DROP POLICY IF EXISTS "Allow all" ON public.user_problems;
DROP POLICY IF EXISTS "Allow all" ON public.solutions;
DROP POLICY IF EXISTS "Allow all" ON public.contributors;
DROP POLICY IF EXISTS "Allow all" ON public.problem_stages;
DROP POLICY IF EXISTS "Allow all" ON public.submissions;

-- Allow all operations for anon key (public access)
CREATE POLICY "Allow all" ON public.user_problems FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow all" ON public.solutions FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow all" ON public.contributors FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow all" ON public.problem_stages FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "Allow all" ON public.submissions FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
