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

**Important:** The Cloudflare tunnel URL changes on every server restart. Update the URL in the app Settings after each restart.

---

## Tech Stack

| Component | Technology |
|-----------|------------|
| Mobile App | Capacitor 8 + Vanilla JS (no framework) |
| Backend | Node.js + Express + sql.js (SQLite) |
| Product Search | OpenFoodFacts API (no API key needed) |
| Tunnel | Cloudflare Quick Tunnel (`cloudflared`) |
| AI Agent | Alfred (OpenClaw) for automated analysis |

---

## Quick Start

### 1. Clone & Install

```bash
git clone https://github.com/Enflixed/kcaltracker.git
cd kcaltracker
npm install
```

### 2. Configure

```bash
cp .env.example .env
# Edit .env and set your NUTRILOG_API_KEY
```

### 3. Start Server

```bash
node server.js
```

### 4. Start Tunnel

```bash
cloudflared tunnel --url http://localhost:3000
# Note: URL changes every restart!
```

### 5. Set up App

1. Install `KalorienTrack-debug.apk` on your Android device
2. In app Settings (⚙️), enter your Cloudflare tunnel URL and API key

---

## Mobile App Screens

| Screen | Purpose |
|--------|---------|
| **Dashboard** | Daily calorie/macro progress bars, weight chart |
| **Log** | Food logging by category (breakfast/lunch/dinner/snacks), product search via OpenFoodFacts |
| **Weight** | Weight entries, history list, bar chart |
| **Profile** | Body metrics (height, weight, age, gender, activity level, goal) |
| **Training** | Workout logging with exercises |
| **Stats** | Weekly summaries and training statistics |

---

## REST API

**Base URL:** `https://your-tunnel.trycloudflare.com`

**Auth:** All endpoints (except `/health`) require header:
```
X-API-Key: your-configured-api-key
```

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Health check (no auth) |
| GET | `/logs` | All logs (optional `?date=YYYY-MM-DD`) |
| GET | `/logs/:date` | Logs for specific date |
| POST | `/logs` | Add single entry |
| POST | `/logs/batch` | Add multiple entries |
| PUT | `/logs/:id` | Update entry |
| DELETE | `/logs/:id` | Delete entry |
| DELETE | `/logs/date/:date` | Delete all entries for date |
| GET | `/favorites` | All favorites |
| POST | `/favorites` | Add favorite |
| DELETE | `/favorites/:id` | Remove favorite |
| GET | `/sync/last-update` | Last sync timestamp |
| POST | `/sync/mark` | Mark sync point |
| GET | `/sync/stats` | Sync statistics |
| GET | `/profile` | Get user profile |
| PUT | `/profile` | Create/update profile |
| GET | `/weight` | All weight logs |
| GET | `/weight/:date` | Weight for specific date |
| POST | `/weight` | Add weight entry |
| DELETE | `/weight/:id` | Delete weight entry |
| GET | `/calculate/tdee` | BMR + TDEE (Mifflin-St. Jeor) |
| GET | `/calculate/macros` | Macro targets based on profile + goal |
| GET | `/stats/week` | Weekly summary with daily breakdown |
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
| GET | `/analysis/latest` | Latest daily/weekly analysis |
| POST | `/analysis` | Save new analysis |

### Log Entry Payload

```json
{
  "date": "2026-06-30",
  "category": "breakfast",
  "name": "Haferflocken",
  "brand": "Gut & Günstig",
  "portion_g": 100,
  "kcal": 371,
  "protein": 13.2,
  "fat": 6.7,
  "carbs": 59.5,
  "time": "08:00"
}
```

### Profile Payload

```json
{
  "height_cm": 180,
  "weight_kg": 75,
  "age": 26,
  "gender": "male",
  "activity_level": "moderate",
  "goal": "bulk"
}
```

**Activity Levels:** `sedentary`, `light`, `moderate`, `active`, `very_active`
**Goals:** `cut`, `bulk`, `maintenance`

---

## TDEE & Macro Calculation

**BMR (Mifflin-St. Jeor):**
- Male: `10 × weight + 6.25 × height − 5 × age + 5`
- Female: `10 × weight + 6.25 × height − 5 × age − 161`

**TDEE Multipliers:**

| Activity | Factor |
|----------|--------|
| sedentary | 1.2 |
| light | 1.375 |
| moderate | 1.55 |
| active | 1.725 |
| very_active | 1.9 |

**Goal Adjustments:**
- `cut`: TDEE × 0.75
- `bulk`: TDEE × 1.15
- `maintenance`: TDEE × 1.0

**Macro Targets (per kg body weight):**

| Goal | Protein | Fat | Carbs |
|------|---------|-----|-------|
| cut | 2.5g | 0.8g | rest |
| bulk | 2.0g | 1.0g | rest |
| maintenance | 2.0g | 1.0g | rest |

---

## Database Schema

```sql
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

CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  height_cm REAL,
  weight_kg REAL,
  age INTEGER,
  gender TEXT DEFAULT 'male',
  activity_level TEXT DEFAULT 'moderate',
  goal TEXT DEFAULT 'maintenance',
  updated_at TEXT
);

CREATE TABLE weight_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  weight_kg REAL NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,  -- daily|weekly
  date TEXT NOT NULL,
  week_start TEXT,
  content TEXT NOT NULL,
  score INTEGER DEFAULT 0,
  UNIQUE(type, date)
);

CREATE TABLE workouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  type TEXT DEFAULT 'full',
  duration_min INTEGER,
  notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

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

CREATE TABLE exercise_library (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  category TEXT DEFAULT 'full',
  muscle_group TEXT DEFAULT ''
);
```

---

## Alfred Integration

Alfred is an AI agent (OpenClaw) that manages this system remotely:

- Read/write nutrition logs via REST API
- Automated daily (22:00 Berlin) and weekly (Sunday 20:00 Berlin) analysis via cron jobs
- Monitor weight trends and nutrition goals
- Manage server maintenance and tunnel restarts

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NUTRILOG_API_KEY` | **Yes** | - | API authentication key (required, no fallback) |

---

## File Structure

```
kcaltracker/
├── index.html           # Complete SPA (~2100 lines, vanilla JS)
├── server.js           # Node.js REST API server
├── package.json        # NPM config
├── .env.example        # Environment template
├── capacitor.config.json
├── vite.config.js
├── android/            # Android native project
│   └── app/
└── README.md
```

---

## Build APK

```bash
npm install
npm run build
# Open android/ in Android Studio
# Build → Build APK(s)
```

Or use the pre-built `KalorienTrack-debug.apk` in the repo root.

---

## License

Private project for Dennis & Alfred.
