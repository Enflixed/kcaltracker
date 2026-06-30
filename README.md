# NutriLog — KalorienTracker

A self-hosted nutrition and weight tracking system with a mobile app, REST API backend, and AI-powered analysis integration.

---

## Architecture Overview

```
┌─────────────────┐      ┌─────────────────┐      ┌─────────────────┐
│   Android App   │─────▶│ Cloudflare      │─────▶│  Node.js Server │
│  (KalorienTrack)│      │ Quick Tunnel    │      │  (Port 3000)    │
└─────────────────┘      └─────────────────┘      └─────────────────┘
         │                                                 │
         │ OpenFoodFacts                                   │ SQLite
         │ (Product Search)                                │ (nutrilog.db)
         │                                                 │
         ▼                                                 ▼
┌─────────────────┐                              ┌─────────────────┐
│  External API   │                              │  Alfred Agent   │
│ (no API key)    │                              │  (Cron Jobs)    │
└─────────────────┘                              └─────────────────┘
```

---

## Components

### 1. Mobile App (`/android`, `index.html`)

**Technology:** Capacitor 8 + Vanilla JS (no framework)

- Single-page HTML/CSS/JS app
- Packaged as Android APK via Capacitor
- Dark theme UI optimized for mobile
- Product search via **OpenFoodFacts API** (no API key required, direct from phone)
- Reads/writes data via REST API to the server

**Screens:**
- **Dashboard** — Daily progress bars, calorie/macro targets, weight chart
- **Log** — Date navigation, category tabs (breakfast/lunch/dinner/snacks), food search, portion selector
- **Weight** — Weight entry, history list, bar chart
- **Profile** — Body metrics (height, weight, age, gender, activity level, goal)
- **Settings** — Server URL configuration

**Key Files:**
- `index.html` — Complete SPA (~2100 lines)
- `capacitor.config.json` — Capacitor configuration
- `android/` — Android native project

### 2. REST API Server (`server.js`)

**Technology:** Node.js + Express + sql.js (SQLite)

**Auth:** API Key via `X-API-Key` header (except `/health`)

**Database:** SQLite file (`nutrilog.db`) — initialized on first run, persisted to disk

**Port:** 3000 (binds to `0.0.0.0`)

**Endpoints:**

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Health check (no auth) |
| GET | `/logs` | All logs (optional `?date=`, `?since=`) |
| GET | `/logs/:date` | Logs for specific date |
| POST | `/logs` | Add single entry |
| POST | `/logs/batch` | Add multiple entries |
| PUT | `/logs/:id` | Update entry |
| DELETE | `/logs/:id` | Delete entry |
| DELETE | `/logs/date/:date` | Delete all entries for date |
| GET | `/profile` | Get user profile |
| PUT | `/profile` | Create/update profile |
| GET | `/weight` | All weight logs |
| GET | `/weight/:date` | Weight for specific date |
| POST | `/weight` | Add weight entry |
| DELETE | `/weight/:id` | Delete weight entry |
| GET | `/calculate/tdee` | BMR + TDEE (Mifflin-St. Jeor) |
| GET | `/calculate/macros` | Macro targets based on profile + goal |
| GET | `/stats/week` | Weekly summary with daily breakdown |
| GET | `/favorites` | All favorites |
| POST | `/favorites` | Add favorite |
| DELETE | `/favorites/:id` | Remove favorite |
| GET | `/analysis/latest` | Latest daily/weekly/training analysis |
| POST | `/analysis` | Save new analysis |
| GET | `/workouts` | All workouts |
| GET | `/workouts/:id` | Workout with exercises |
| POST | `/workouts` | Create workout |
| PUT | `/workouts/:id` | Update workout |
| DELETE | `/workouts/:id` | Delete workout |
| POST | `/workouts/:id/exercises` | Add exercise to workout |
| PUT | `/exercises/:id` | Update exercise |
| DELETE | `/exercises/:id` | Delete exercise |
| GET | `/exercises/library` | Exercise library |
| POST | `/exercises/library` | Add to library |
| DELETE | `/exercises/library/:id` | Remove from library |
| GET | `/stats/training` | Training statistics |

### 3. Cloudflare Quick Tunnel

**Technology:** `cloudflared` (Cloudflare's tunneling tool)

- Creates a public HTTPS URL that routes to `localhost:3000`
- **URL changes on every restart** (Quick Tunnel limitation)
- No authentication on the tunnel itself — API key protects the API
- Starts via: `cloudflared.exe tunnel --url http://localhost:3000`

**Current URL:** `https://sign-cat-materials-multi.trycloudflare.com`

### 4. Alfred Integration

**Role:** AI agent (me) that manages the system remotely

**What I do:**
- Read/write nutrition logs via REST API
- Trigger and store analysis results
- Monitor weight progress
- Manage cron jobs for automated daily/weekly analysis
- Update server URL after tunnel restarts

**Cron Jobs:**
- Daily analysis: 22:00 Berlin time
- Weekly analysis: Sunday 20:00 Berlin time
- Training analysis: configurable

**Scripts:**
- `nutrilog-analysis-cron.js` — Generates daily/weekly nutrition analysis
- `nutrilog-training-analysis.js` — Generates training weekly report

---

## Database Schema

```sql
-- Nutrition logs
CREATE TABLE logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  category TEXT NOT NULL,  -- breakfast|lunch|dinner|snacks
  name TEXT NOT NULL,
  portion_g INTEGER DEFAULT 100,
  kcal REAL DEFAULT 0,
  protein REAL DEFAULT 0,
  fat REAL DEFAULT 0,
  carbs REAL DEFAULT 0,
  time TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Favorites
CREATE TABLE favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  brand TEXT DEFAULT '',
  calories REAL DEFAULT 0,
  protein REAL DEFAULT 0,
  fat REAL DEFAULT 0,
  carbs REAL DEFAULT 0,
  UNIQUE(name, brand)
);

-- User profile (body metrics + goal)
CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  height_cm REAL,
  weight_kg REAL,
  age INTEGER,
  gender TEXT DEFAULT 'male',
  activity_level TEXT DEFAULT 'moderate',  -- sedentary|light|moderate|active|very_active
  goal TEXT DEFAULT 'maintenance',          -- cut|bulk|maintenance
  updated_at TEXT
);

-- Daily weight entries
CREATE TABLE weight_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  weight_kg REAL NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- AI-generated analyses
CREATE TABLE analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,  -- daily|weekly|training_weekly
  date TEXT NOT NULL,
  week_start TEXT,
  content TEXT NOT NULL,  -- JSON
  score INTEGER DEFAULT 0,
  UNIQUE(type, date)
);

-- Workouts
CREATE TABLE workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  type TEXT DEFAULT 'full',
  duration_min INTEGER,
  notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Exercises within workouts
CREATE TABLE exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workout_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  sets INTEGER DEFAULT 3,
  reps INTEGER DEFAULT 10,
  weight_kg REAL DEFAULT 0,
  rpe INTEGER,
  notes TEXT DEFAULT '',
  sort_order INTEGER DEFAULT 0,
  FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE CASCADE
);

-- Exercise library
CREATE TABLE exercise_library (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  category TEXT DEFAULT 'full',
  muscle_group TEXT DEFAULT ''
);
```

---

## How Product Search Works

The app searches products directly via OpenFoodFacts API (no API key needed):

```
GET https://world.openfoodfacts.org/cgi/search.pl
  ?search_terms=<query>
  &search_simple=1
  &action=process
  &json=1
  &page_size=10
  &fields=product_name,product_name_de,brands,nutriments
```

This means:
- Product search works from the phone without any server dependency
- Server only stores the user's logged entries
- No API rate limits from the app side

---

## TDEE/Macro Calculation

**BMR (Mifflin-St. Jeor):**
- Male: `10 × weight_kg + 6.25 × height_cm − 5 × age + 5`
- Female: `10 × weight_kg + 6.25 × height_cm − 5 × age − 161`

**TDEE:** `BMR × activity_factor`
| Activity Level | Factor |
|---------------|--------|
| sedentary | 1.2 |
| light | 1.375 |
| moderate | 1.55 |
| active | 1.725 |
| very_active | 1.9 |

**Goal Adjustments:**
| Goal | kcal Adjustment |
|------|----------------|
| cut | TDEE × 0.75 (−25%) |
| bulk | TDEE × 1.15 (+15%) |
| maintenance | TDEE |

**Macro Targets (per kg body weight):**
| Goal | Protein | Fat | Carbs |
|------|---------|-----|-------|
| cut | 2.5g | 0.8g | rest |
| bulk | 2.0g | 1.0g | rest |
| maintenance | 2.0g | 1.0g | rest |

---

## Setup & Running

### Prerequisites
- Node.js (v18+)
- Cloudflared (`cloudflared.exe`)
- Android SDK (for APK build)

### Start Server
```powershell
cd C:\nutrilog
node server.js
```

### Start Tunnel
```cmd
cd C:\cloudflared
cloudflared.exe tunnel --url http://localhost:3000
```

### Update App URL
After tunnel restart, update URL in app Settings (⚙️).

### Build APK
```bash
cd /home/jarvi/kcaltrack
npm run build
# Then in Android Studio:
# Build → Build Bundle(s) / APK(s) → Build APK(s)
```

---

## File Structure

```
kcaltrack/
├── index.html           # Complete SPA (HTML/CSS/JS)
├── server.js           # Node.js REST API server
├── package.json        # NPM config (Capacitor dependencies)
├── capacitor.config.json
├── vite.config.js      # Vite build config
├── dist/               # Built web assets
├── android/            # Android native project
│   └── app/src/main/assets/public/
│       └── index.html  # Copied for APK build
└── KalorienTrack-debug.apk
```

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `NUTRILOG_API_KEY` | `Nutrilog2026!` | API authentication key |

---

## Alfred's Role (AI Agent)

I run as an AI agent on the OpenClaw platform and manage this system by:

1. **Remote API access** — I can read/write all endpoints via curl
2. **Automated analysis** — Cron jobs trigger me to generate daily/weekly reports
3. **Maintenance** — Server restarts, tunnel URL updates, troubleshooting
4. **Monitoring** — Track weight trends, nutrition goals, training progress

I store my operational notes in `TOOLS.md` (API URLs, cron job IDs, workflow scripts).
