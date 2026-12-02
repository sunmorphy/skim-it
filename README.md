# skim.it

**skim.it** is a web-based study and exam simulation platform for university students. It turns lecture modules, slides, and personal notes into structured topic summaries and randomized practice exams without repeating previously seen questions.

## How It Works

1. **Create a Subject** — Organize your courses by creating a workspace for each subject.
2. **Upload Study Materials** — Add `PDF`, `DOCX`, `PPTX`, `MD`, or `TXT` files. Text extraction runs directly in your browser so raw files are never stored on the server.
3. **Review Topic Summaries** — Automatically detect chapters or modules and generate concise summaries with key terms.
4. **Take Practice Exams** — Whenever you start an exam on a subject, choose between **50 multiple-choice questions** or **5 essay questions** with an optional 90-minute timer, anti-duplication question generation, and automated AI grading.

## Key Features

- **Browser-Side File Parsing**: Extracts text from `PDF`, `DOCX`, `PPTX`, `MD`, and `TXT` locally in the browser (0-byte server file storage).
- **Topic-Level Summaries**: Breaks course materials into topics and saves key points and terminology for quick review.
- **Flexible Exam Formats**: Pick either 50 multiple-choice questions or 5 essay questions per exam session—subjects are never locked to a single format.
- **Anti-Duplication Question Generation**: Generates fresh questions on each attempt while avoiding repeats from earlier sessions.
- **Built-in AI or BYOK**: Use the built-in **skim.it AI** monthly quota (with an optional Pro upgrade) or connect your own API key (**Google Gemini**, **Groq**, or **OpenRouter**) in Settings.
- **MCP Integration**: Exposes a Model Context Protocol (`/mcp`) endpoint so you can connect compatible AI clients to browse your subjects, read extracted materials, and save generated summaries or quizzes.

## Architecture Overview

- **Frontend & API**: Next.js (App Router), React, Tailwind CSS
- **Database & Auth**: Supabase (PostgreSQL with Row Level Security)
- **Deployment**: Cloudflare Workers via OpenNext
