const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const initSqlJs = require('sql.js');

const app = express();
const PORT = 3000;

// API Key authentication
const API_KEY = process.env.NUTRILOG_API_KEY;
if (!API_KEY) {
  console.error('ERROR: NUTRILOG_API_KEY environment variable is required');
  process.exit(1);
}

// Middleware
app.use(cors());
app.use(express.json());

// Middleware to check API key
function authMiddleware(req, res, next) {
  const key = req.headers['x-api-key'];
  if (!key || key !== API_KEY) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized - valid API key required',
      hint: 'Send X-API-Key header with your requests'
    });
  }
  next();
}

// Health check - no auth required
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// Apply auth to all other routes
app.use(authMiddleware);

// Database setup
const dbPath = path.join(__dirname, 'nutrilog.db');

let db;

async function initDatabase() {
  const SQL = await initSqlJs();

  // Load existing DB or create new one
  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  // Initialize tables
  db.run(`
    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      portion_g INTEGER NOT NULL DEFAULT 100,
      kcal REAL NOT NULL DEFAULT 0,
      protein REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      time TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS favorites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      brand TEXT DEFAULT '',
      calories REAL NOT NULL DEFAULT 0,
      protein REAL NOT NULL DEFAULT 0,
      fat REAL NOT NULL DEFAULT 0,
      carbs REAL NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(name, brand)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT
    )
  `);

  db.run('CREATE INDEX IF NOT EXISTS idx_logs_date ON logs(date)');
  db.run('CREATE INDEX IF NOT EXISTS idx_logs_category ON logs(category)');

  // Profile table for body metrics and goals
  db.run(`
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      height_cm REAL,
      weight_kg REAL,
      age INTEGER,
      gender TEXT DEFAULT 'male',
      activity_level TEXT DEFAULT 'moderate',
      goal TEXT DEFAULT 'maintenance',
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // Weight log table for daily weight entries
  db.run(`
    CREATE TABLE IF NOT EXISTS weight_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL UNIQUE,
      weight_kg REAL NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run('CREATE INDEX IF NOT EXISTS idx_weight_logs_date ON weight_logs(date)');

  // Analyses table for daily and weekly AI analysis
  db.run(`
    CREATE TABLE IF NOT EXISTS analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('daily', 'weekly', 'training_weekly')),
      date TEXT NOT NULL,
      week_start TEXT,
      content TEXT NOT NULL,
      score INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(type, date)
    )
  `);

  db.run('CREATE INDEX IF NOT EXISTS idx_analyses_type ON analyses(type)');

  // Migration: update CHECK constraint for analyses table to allow training_weekly
  try {
    const tableInfo = db.exec("SELECT sql FROM sqlite_master WHERE type='table' AND name='analyses'")[0];
    if (tableInfo && tableInfo.values[0] && !tableInfo.values[0][0].includes('training_weekly')) {
      console.log('[Migration] Updating analyses table CHECK constraint...');
      // Create new table with updated constraint and copy data
      db.run(`CREATE TABLE IF NOT EXISTS analyses_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK(type IN ('daily', 'weekly', 'training_weekly')),
        date TEXT NOT NULL,
        week_start TEXT,
        content TEXT NOT NULL,
        score INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now')),
        UNIQUE(type, date)
      )`);
      db.run('INSERT INTO analyses_new SELECT * FROM analyses');
      db.run('DROP TABLE analyses');
      db.run('ALTER TABLE analyses_new RENAME TO analyses');
      console.log('[Migration] analyses table updated successfully');
      saveDatabase();
    }
  } catch (e) {
    console.error('[Migration] Failed:', e.message);
  }

  // ============ WORKOUTS TABLE ============
  db.run(`
    CREATE TABLE IF NOT EXISTS workouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'full',
      duration_min INTEGER,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);


  db.run(`
    CREATE TABLE IF NOT EXISTS exercises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workout_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      sets INTEGER DEFAULT 3,
      reps INTEGER DEFAULT 10,
      weight_kg REAL DEFAULT 0,
      rpe INTEGER,
      notes TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE CASCADE
    )
  `);


  db.run(`
    CREATE TABLE IF NOT EXISTS exercise_library (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category TEXT DEFAULT 'full',
      muscle_group TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run('CREATE INDEX IF NOT EXISTS idx_workouts_date ON workouts(date)');
  db.run('CREATE INDEX IF NOT EXISTS idx_exercises_workout ON exercises(workout_id)');

  // Insert some default exercises if library is empty
  const libCount = queryOne('SELECT COUNT(*) as c FROM exercise_library');
  if (libCount.c === 0) {
    const defaultExercises = [
      ['Bankdrücken', 'chest', 'Brust'],
      ['Schrägbankdrücken', 'chest', 'Brust'],
      ['Fliegende Bewegungen', 'chest', 'Brust'],
      ['Klimmzüge', 'back', 'Rücken'],
      ['Lat-Zugmaschine', 'back', 'Rücken'],
      ['Rudern', 'back', 'Rücken'],
      ['Schulterdrücken', 'shoulders', 'Schultern'],
      ['Seitheben', 'shoulders', 'Schultern'],
      ['Trizeps Drücken', 'arms', 'Arme'],
      ['Bizeps Curls', 'arms', 'Arme'],
      ['Kniebeugen', 'legs', 'Beine'],
      ['Beinpresse', 'legs', 'Beine'],
      ['Ausfallschritte', 'legs', 'Beine'],
      ['Wadenheben', 'legs', 'Beine'],
      ['Plank', 'core', 'Core'],
      ['Crunches', 'core', 'Core'],
      ['Russian Twist', 'core', 'Core'],
      ['Laufband', 'cardio', 'Cardio'],
      ['Crosstrainer', 'cardio', 'Cardio'],
      ['Fahrrad', 'cardio', 'Cardio']
    ];
    defaultExercises.forEach(([name, cat, muscle]) => {
      db.run('INSERT OR IGNORE INTO exercise_library (name, category, muscle_group) VALUES (?, ?, ?)', [name, cat, muscle]);
    });
  }

  saveDatabase();
  console.log('📁 Database initialized');
}

function saveDatabase() {
  if (db) {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(dbPath, buffer);
  }
}

// Helper: run a query and return all rows as objects
function queryAll(sql, params = []) {
  const rows = [];
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

// Helper: run a query and return first row as object
function queryOne(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  let row = null;
  if (stmt.step()) row = stmt.getAsObject();
  stmt.free();
  return row;
}

// Helper: get or create sync meta
function getSyncMeta(key, defaultValue = '') {
  const row = queryOne('SELECT value FROM sync_meta WHERE key = ?', [key]);
  return row ? row.value || defaultValue : defaultValue;
}

function setSyncMeta(key, value) {
  db.run('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)', [key, value]);
  saveDatabase();
}

// ============ LOGS API ============

// GET /logs - all logs or by date
app.get('/logs', (req, res) => {
  try {
    const { date, since } = req.query;
    let rows;

    if (date) {
      rows = queryAll('SELECT * FROM logs WHERE date = ? ORDER BY time ASC', [date]);
    } else if (since) {
      rows = queryAll("SELECT * FROM logs WHERE created_at > ? ORDER BY date ASC, time ASC", [since]);
    } else {
      rows = queryAll("SELECT * FROM logs WHERE date >= date('now', '-30 days') ORDER BY date DESC, time ASC");
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /logs/:date - get specific date
app.get('/logs/:date', (req, res) => {
  try {
    const { date } = req.params;
    const rows = queryAll('SELECT * FROM logs WHERE date = ? ORDER BY time ASC', [date]);
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /logs - add new entry
app.post('/logs', (req, res) => {
  try {
    const { date, category, name, portion_g, kcal, protein, fat, carbs, time } = req.body;

    if (!date || !category || !name || !time) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    db.run(`
      INSERT INTO logs (date, category, name, portion_g, kcal, protein, fat, carbs, time)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      date,
      category,
      name,
      portion_g || 100,
      kcal || 0,
      protein || 0,
      fat || 0,
      carbs || 0,
      time
    ]);

    const lastId = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
    saveDatabase();

    const newEntry = queryOne('SELECT * FROM logs WHERE id = ?', [lastId]);

    res.json({ success: true, data: newEntry });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /logs/batch - add multiple entries
app.post('/logs/batch', (req, res) => {
  try {
    const { entries } = req.body;

    if (!Array.isArray(entries)) {
      return res.status(400).json({ success: false, error: 'entries must be an array' });
    }

    const results = [];
    for (const item of entries) {
      db.run(`
        INSERT INTO logs (date, category, name, portion_g, kcal, protein, fat, carbs, time)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        item.date,
        item.category,
        item.name,
        item.portion_g || 100,
        item.kcal || 0,
        item.protein || 0,
        item.fat || 0,
        item.carbs || 0,
        item.time
      ]);
      const lastId = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
      results.push({ id: lastId, ...item });
    }
    saveDatabase();

    res.json({ success: true, data: results });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /logs/:id - update entry
app.put('/logs/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { category, name, portion_g, kcal, protein, fat, carbs, time } = req.body;

    const existing = queryOne('SELECT * FROM logs WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Entry not found' });
    }

    db.run(`
      UPDATE logs SET
        category = ?,
        name = ?,
        portion_g = ?,
        kcal = ?,
        protein = ?,
        fat = ?,
        carbs = ?,
        time = ?
      WHERE id = ?
    `, [
      category ?? existing.category,
      name ?? existing.name,
      portion_g ?? existing.portion_g,
      kcal ?? existing.kcal,
      protein ?? existing.protein,
      fat ?? existing.fat,
      carbs ?? existing.carbs,
      time ?? existing.time,
      parseInt(id)
    ]);

    saveDatabase();
    const updated = queryOne('SELECT * FROM logs WHERE id = ?', [parseInt(id)]);

    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /logs/:id - delete entry
app.delete('/logs/:id', (req, res) => {
  try {
    const { id } = req.params;

    const existing = queryOne('SELECT * FROM logs WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Entry not found' });
    }

    db.run('DELETE FROM logs WHERE id = ?', [parseInt(id)]);
    saveDatabase();

    res.json({ success: true, deleted: parseInt(id) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /logs/date/:date - delete all entries for a date
app.delete('/logs/date/:date', (req, res) => {
  try {
    const { date } = req.params;
    const { category } = req.query;

    let query = 'DELETE FROM logs WHERE date = ?';
    let params = [date];

    if (category) {
      query += ' AND category = ?';
      params.push(category);
    }

    db.run(query, params);
    saveDatabase();

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ FAVORITES API ============

// GET /favorites - get all favorites
app.get('/favorites', (req, res) => {
  try {
    const rows = queryAll('SELECT * FROM favorites ORDER BY name ASC');
    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /favorites - add favorite
app.post('/favorites', (req, res) => {
  try {
    const { name, brand, calories, protein, fat, carbs } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, error: 'Name is required' });
    }

    db.run(`
      INSERT OR REPLACE INTO favorites (name, brand, calories, protein, fat, carbs)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
      name,
      brand || '',
      calories || 0,
      protein || 0,
      fat || 0,
      carbs || 0
    ]);
    saveDatabase();

    const favorite = queryOne('SELECT * FROM favorites WHERE name = ? AND brand = ?', [name, brand || '']);

    res.json({ success: true, data: favorite });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /favorites/:id - remove favorite
app.delete('/favorites/:id', (req, res) => {
  try {
    const { id } = req.params;

    const existing = queryOne('SELECT * FROM favorites WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Favorite not found' });
    }

    db.run('DELETE FROM favorites WHERE id = ?', [parseInt(id)]);
    saveDatabase();

    res.json({ success: true, deleted: parseInt(id) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ SYNC API ============

// GET /sync/last-update - get last sync timestamp
app.get('/sync/last-update', (req, res) => {
  try {
    const lastUpdate = getSyncMeta('last_update', null);
    res.json({ success: true, lastUpdate });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /sync/mark - mark sync complete
app.post('/sync/mark', (req, res) => {
  try {
    const { timestamp } = req.body;
    setSyncMeta('last_update', timestamp || new Date().toISOString());
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /sync/stats - get sync statistics
app.get('/sync/stats', (req, res) => {
  try {
    const totalLogs = queryOne('SELECT COUNT(*) as count FROM logs')?.count || 0;
    const totalFavorites = queryOne('SELECT COUNT(*) as count FROM favorites')?.count || 0;
    const datesWithLogs = queryOne('SELECT COUNT(DISTINCT date) as count FROM logs')?.count || 0;
    const lastUpdate = getSyncMeta('last_update', null);

    res.json({
      success: true,
      stats: {
        totalLogs,
        totalFavorites,
        datesWithLogs,
        lastUpdate
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ PROFILE API ============

// GET /profile - get profile
app.get('/profile', (req, res) => {
  try {
    const row = queryOne('SELECT * FROM profile WHERE id = 1');
    res.json({ success: true, data: row || null });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /profile - create or update profile
app.put('/profile', (req, res) => {
  try {
    const { height_cm, weight_kg, age, gender, activity_level, goal } = req.body;

    db.run(`
      INSERT OR REPLACE INTO profile (id, height_cm, weight_kg, age, gender, activity_level, goal, updated_at)
      VALUES (1, ?, ?, ?, ?, ?, ?, datetime('now'))
    `, [
      height_cm || null,
      weight_kg || null,
      age || null,
      gender || 'male',
      activity_level || 'moderate',
      goal || 'maintenance'
    ]);
    saveDatabase();

    const profile = queryOne('SELECT * FROM profile WHERE id = 1');
    res.json({ success: true, data: profile });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ WEIGHT LOGS API ============

// GET /weight - get all weight logs (optionally by date range)
app.get('/weight', (req, res) => {
  try {
    const { since, limit } = req.query;
    let rows;

    if (since) {
      rows = queryAll('SELECT * FROM weight_logs WHERE date >= ? ORDER BY date DESC', [since]);
    } else {
      rows = queryAll('SELECT * FROM weight_logs ORDER BY date DESC' + (limit ? ` LIMIT ${parseInt(limit)}` : ''));
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /weight/:date - get weight for specific date
app.get('/weight/:date', (req, res) => {
  try {
    const { date } = req.params;
    const row = queryOne('SELECT * FROM weight_logs WHERE date = ?', [date]);
    res.json({ success: true, data: row || null });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /weight - add weight entry
app.post('/weight', (req, res) => {
  try {
    const { date, weight_kg } = req.body;

    if (!date || weight_kg == null) {
      return res.status(400).json({ success: false, error: 'date and weight_kg are required' });
    }

    db.run(`
      INSERT OR REPLACE INTO weight_logs (date, weight_kg)
      VALUES (?, ?)
    `, [date, weight_kg]);
    saveDatabase();

    const entry = queryOne('SELECT * FROM weight_logs WHERE date = ?', [date]);
    res.json({ success: true, data: entry });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /weight/:id - delete weight entry
app.delete('/weight/:id', (req, res) => {
  try {
    const { id } = req.params;

    const existing = queryOne('SELECT * FROM weight_logs WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Weight entry not found' });
    }

    db.run('DELETE FROM weight_logs WHERE id = ?', [parseInt(id)]);
    saveDatabase();

    res.json({ success: true, deleted: parseInt(id) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ CALCULATE API ============

// Activity factor mapping
const ACTIVITY_FACTORS = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9
};

// GET /calculate/tdee - calculate TDEE from profile
app.get('/calculate/tdee', (req, res) => {
  try {
    const profile = queryOne('SELECT * FROM profile WHERE id = 1');

    if (!profile || !profile.weight_kg || !profile.height_cm || !profile.age) {
      return res.status(400).json({ success: false, error: 'Profile incomplete. Need height, weight, age.' });
    }

    const { height_cm, weight_kg, age, gender, activity_level } = profile;

    // Mifflin-St. Jeor
    let bmr;
    if (gender === 'female') {
      bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age - 161;
    } else {
      bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age + 5;
    }

    const factor = ACTIVITY_FACTORS[activity_level] || 1.55;
    const tdee = Math.round(bmr * factor);

    res.json({
      success: true,
      data: {
        bmr: Math.round(bmr),
        tdee,
        activity_level,
        factor
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /calculate/macros - calculate macro targets based on profile + goal
app.get('/calculate/macros', (req, res) => {
  try {
    const profile = queryOne('SELECT * FROM profile WHERE id = 1');

    if (!profile || !profile.weight_kg || !profile.height_cm || !profile.age) {
      return res.status(400).json({ success: false, error: 'Profile incomplete. Need height, weight, age.' });
    }

    const { weight_kg, height_cm, age, gender, activity_level, goal } = profile;

    // Calculate BMR
    let bmr;
    if (gender === 'female') {
      bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age - 161;
    } else {
      bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age + 5;
    }

    const factor = ACTIVITY_FACTORS[activity_level] || 1.55;
    const tdee = Math.round(bmr * factor);

    // Apply goal adjustment
    let targetKcal;
    if (goal === 'cut') {
      targetKcal = Math.round(tdee * 0.75); // -25%
    } else if (goal === 'bulk') {
      targetKcal = Math.round(tdee * 1.15); // +15%
    } else {
      targetKcal = tdee;
    }

    // Macro calculation
    let proteinG, fatG;
    if (goal === 'cut') {
      proteinG = Math.round(weight_kg * 2.5);
      fatG = Math.round(weight_kg * 0.8);
    } else if (goal === 'bulk') {
      proteinG = Math.round(weight_kg * 2.0);
      fatG = Math.round(weight_kg * 1.0);
    } else {
      proteinG = Math.round(weight_kg * 2.0);
      fatG = Math.round(weight_kg * 1.0);
    }

    // Carbs: rest of calories
    const proteinKcal = proteinG * 4;
    const fatKcal = fatG * 9;
    const carbKcal = targetKcal - proteinKcal - fatKcal;
    const carbG = Math.round(carbKcal / 4);

    res.json({
      success: true,
      data: {
        bmr: Math.round(bmr),
        tdee,
        targetKcal,
        goal,
        macros: {
          protein_g: proteinG,
          fat_g: fatG,
          carbs_g: carbG,
          protein_kcal: proteinKcal,
          fat_kcal: fatKcal,
          carbs_kcal: carbKcal
        }
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ STATS API ============

// GET /stats/week - weekly summary with daily breakdown
app.get('/stats/week', (req, res) => {
  try {
    // Get profile for target macros
    const profile = queryOne('SELECT * FROM profile WHERE id = 1');
    const macrosRes = calculateMacros(profile);
    const targets = macrosRes ? macrosRes.macros : null;

    // Get last 7 days of logs
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      const logs = queryAll('SELECT * FROM logs WHERE date = ?', [dateStr]);

      const totals = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
      logs.forEach(l => {
        totals.kcal += l.kcal || 0;
        totals.protein += l.protein || 0;
        totals.fat += l.fat || 0;
        totals.carbs += l.carbs || 0;
      });

      // Get weight for this day
      const weightEntry = queryOne('SELECT weight_kg FROM weight_logs WHERE date = ?', [dateStr]);

      days.push({
        date: dateStr,
        weekday: d.toLocaleDateString('de-DE', { weekday: 'short' }),
        hasLogs: logs.length > 0,
        entryCount: logs.length,
        totals,
        weight_kg: weightEntry ? weightEntry.weight_kg : null
      });
    }

    // Weekly totals
    const weeklyTotals = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
    let daysWithLogs = 0;
    days.forEach(day => {
      weeklyTotals.kcal += day.totals.kcal;
      weeklyTotals.protein += day.totals.protein;
      weeklyTotals.fat += day.totals.fat;
      weeklyTotals.carbs += day.totals.carbs;
      if (day.hasLogs) daysWithLogs++;
    });

    // Average per day
    const avgDays = daysWithLogs || 1;
    const avg = {
      kcal: Math.round(weeklyTotals.kcal / avgDays),
      protein: Math.round(weeklyTotals.protein / avgDays * 10) / 10,
      fat: Math.round(weeklyTotals.fat / avgDays * 10) / 10,
      carbs: Math.round(weeklyTotals.carbs / avgDays * 10) / 10
    };

    res.json({
      success: true,
      data: {
        days,
        weeklyTotals,
        avgPerDay: avg,
        daysWithLogs,
        targets // macro targets from profile
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Helper: calculate macros from profile (reused by multiple endpoints)
function calculateMacros(profile) {
  if (!profile || !profile.height_cm || !profile.weight_kg || !profile.age) {
    return null;
  }

  const { height_cm, weight_kg, age, gender, activity_level, goal } = profile;

  const ACTIVITY_FACTORS = {
    sedentary: 1.2,
    light: 1.375,
    moderate: 1.55,
    active: 1.725,
    very_active: 1.9
  };

  let bmr;
  if (gender === 'female') {
    bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age - 161;
  } else {
    bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age + 5;
  }

  const factor = ACTIVITY_FACTORS[activity_level] || 1.55;
  const tdee = Math.round(bmr * factor);

  let targetKcal;
  if (goal === 'cut') targetKcal = Math.round(tdee * 0.75);
  else if (goal === 'bulk') targetKcal = Math.round(tdee * 1.15);
  else targetKcal = tdee;

  let proteinG, fatG;
  if (goal === 'cut') {
    proteinG = Math.round(weight_kg * 2.5);
    fatG = Math.round(weight_kg * 0.8);
  } else if (goal === 'bulk') {
    proteinG = Math.round(weight_kg * 2.0);
    fatG = Math.round(weight_kg * 1.0);
  } else {
    proteinG = Math.round(weight_kg * 2.0);
    fatG = Math.round(weight_kg * 1.0);
  }

  const proteinKcal = proteinG * 4;
  const fatKcal = fatG * 9;
  const carbsKcal = targetKcal - proteinKcal - fatKcal;
  const carbsG = Math.round(carbsKcal / 4);

  return {
    bmr: Math.round(bmr),
    tdee,
    targetKcal,
    goal,
    macros: {
      protein_g: proteinG,
      fat_g: fatG,
      carbs_g: carbsG,
      protein_kcal: proteinKcal,
      fat_kcal: fatKcal,
      carbs_kcal: carbsKcal
    }
  };
}

// ============ WORKOUTS API ============

// GET /workouts - get all workouts (optionally by date range)
app.get('/workouts', (req, res) => {
  try {
    const { since, limit } = req.query;
    let rows;

    if (since) {
      rows = queryAll('SELECT * FROM workouts WHERE date >= ? ORDER BY date DESC', [since]);
    } else {
      rows = queryAll('SELECT * FROM workouts ORDER BY date DESC' + (limit ? ` LIMIT ${parseInt(limit)}` : ''));
    }

    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});


// GET /workouts/:id - get workout with exercises
app.get('/workouts/:id', (req, res) => {
  try {
    const { id } = req.params;
    const workout = queryOne('SELECT * FROM workouts WHERE id = ?', [parseInt(id)]);

    if (!workout) {
      return res.status(404).json({ success: false, error: 'Workout not found' });
    }

    const exercises = queryAll('SELECT * FROM exercises WHERE workout_id = ? ORDER BY sort_order ASC', [parseInt(id)]);

    res.json({ success: true, data: { ...workout, exercises } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /workouts - create new workout
app.post('/workouts', (req, res) => {
  try {
    const { date, type, duration_min, notes } = req.body;


    if (!date) {
      return res.status(400).json({ success: false, error: 'date is required' });
    }

    db.run(`
      INSERT INTO workouts (date, type, duration_min, notes)
      VALUES (?, ?, ?, ?)
    `, [date, type || 'full', duration_min || null, notes || '']);


    const lastId = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
    saveDatabase();

    const workout = queryOne('SELECT * FROM workouts WHERE id = ?', [lastId]);
    res.json({ success: true, data: { ...workout, exercises: [] } });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /workouts/:id - update workout
app.put('/workouts/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { date, type, duration_min, notes } = req.body;


    const existing = queryOne('SELECT * FROM workouts WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Workout not found' });
    }

    db.run(`
      UPDATE workouts SET date = ?, type = ?, duration_min = ?, notes = ?
      WHERE id = ?
    `, [
      date ?? existing.date,
      type ?? existing.type,
      duration_min ?? existing.duration_min,
      notes ?? existing.notes,
      parseInt(id)
    ]);

    saveDatabase();
    const updated = queryOne('SELECT * FROM workouts WHERE id = ?', [parseInt(id)]);
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /workouts/:id - delete workout
app.delete('/workouts/:id', (req, res) => {
  try {
    const { id } = req.params;

    const existing = queryOne('SELECT * FROM workouts WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Workout not found' });
    }

    db.run('DELETE FROM exercises WHERE workout_id = ?', [parseInt(id)]);
    db.run('DELETE FROM workouts WHERE id = ?', [parseInt(id)]);
    saveDatabase();

    res.json({ success: true, deleted: parseInt(id) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ EXERCISES API ============

// POST /workouts/:id/exercises - add exercise to workout
app.post('/workouts/:id/exercises', (req, res) => {
  try {
    const { id } = req.params;
    const { name, sets, reps, weight_kg, rpe, notes } = req.body;


    const workout = queryOne('SELECT * FROM workouts WHERE id = ?', [parseInt(id)]);
    if (!workout) {
      return res.status(404).json({ success: false, error: 'Workout not found' });
    }

    if (!name) {
      return res.status(400).json({ success: false, error: 'name is required' });
    }

    // Get max sort_order for this workout
    const maxOrder = queryOne('SELECT MAX(sort_order) as m FROM exercises WHERE workout_id = ?', [parseInt(id)]);
    const sortOrder = (maxOrder?.m || 0) + 1;

    db.run(`
      INSERT INTO exercises (workout_id, name, sets, reps, weight_kg, rpe, notes, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [parseInt(id), name, sets || 3, reps || 10, weight_kg || 0, rpe || null, notes || '', sortOrder]);

    const lastId = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
    saveDatabase();

    const exercise = queryOne('SELECT * FROM exercises WHERE id = ?', [lastId]);
    res.json({ success: true, data: exercise });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /exercises/:id - update exercise
app.put('/exercises/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, sets, reps, weight_kg, rpe, notes, sort_order } = req.body;

    const existing = queryOne('SELECT * FROM exercises WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Exercise not found' });
    }

    db.run(`
      UPDATE exercises SET name = ?, sets = ?, reps = ?, weight_kg = ?, rpe = ?, notes = ?, sort_order = ?
      WHERE id = ?
    `, [
      name ?? existing.name,
      sets ?? existing.sets,
      reps ?? existing.reps,
      weight_kg ?? existing.weight_kg,
      rpe ?? existing.rpe,
      notes ?? existing.notes,
      sort_order ?? existing.sort_order,
      parseInt(id)
    ]);


    saveDatabase();
    const updated = queryOne('SELECT * FROM exercises WHERE id = ?', [parseInt(id)]);
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /exercises/:id - delete exercise
app.delete('/exercises/:id', (req, res) => {
  try {
    const { id } = req.params;

    const existing = queryOne('SELECT * FROM exercises WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Exercise not found' });
    }

    db.run('DELETE FROM exercises WHERE id = ?', [parseInt(id)]);
    saveDatabase();

    res.json({ success: true, deleted: parseInt(id) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ EXERCISE LIBRARY API ============

// GET /exercises/library - get all exercises in library
app.get('/exercises/library', (req, res) => {
  try {
    const { category } = req.query;
    let rows;

    if (category) {
      rows = queryAll('SELECT * FROM exercise_library WHERE category = ? ORDER BY name ASC', [category]);
    } else {
      rows = queryAll('SELECT * FROM exercise_library ORDER BY category, name ASC');
    }


    res.json({ success: true, data: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /exercises/library - add exercise to library
app.post('/exercises/library', (req, res) => {
  try {
    const { name, category, muscle_group } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, error: 'name is required' });
    }

    db.run(`
      INSERT OR IGNORE INTO exercise_library (name, category, muscle_group)
      VALUES (?, ?, ?)
    `, [name, category || 'full', muscle_group || '']);
    saveDatabase();

    const exercise = queryOne('SELECT * FROM exercise_library WHERE name = ?', [name]);
    res.json({ success: true, data: exercise });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /exercises/library/:id - remove from library
app.delete('/exercises/library/:id', (req, res) => {
  try {
    const { id } = req.params;

    const existing = queryOne('SELECT * FROM exercise_library WHERE id = ?', [parseInt(id)]);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Exercise not found' });
    }

    db.run('DELETE FROM exercise_library WHERE id = ?', [parseInt(id)]);
    saveDatabase();

    res.json({ success: true, deleted: parseInt(id) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ TRAINING STATS API ============

// GET /stats/training - training statistics
app.get('/stats/training', (req, res) => {
  try {
    const { days } = req.query;
    const daysLimit = parseInt(days) || 30;

    // Get workouts in date range
    const workouts = queryAll(`
      SELECT * FROM workouts
      WHERE date >= date('now', '-${daysLimit} days')
      ORDER BY date DESC
    `);

    // Get all exercises for these workouts
    const workoutIds = workouts.map(w => w.id);
    let exercises = [];
    if (workoutIds.length > 0) {
      const placeholders = workoutIds.map(() => '?').join(',');
      exercises = queryAll(`SELECT * FROM exercises WHERE workout_id IN (${placeholders})`, workoutIds);
    }

    // Group exercises by workout
    const exercisesByWorkout = {};
    exercises.forEach(ex => {
      if (!exercisesByWorkout[ex.workout_id]) exercisesByWorkout[ex.workout_id] = [];
      exercisesByWorkout[ex.workout_id].push(ex);
    });

    // Calculate stats
    const totalWorkouts = workouts.length;
    const totalDuration = workouts.reduce((sum, w) => sum + (w.duration_min || 0), 0);
    const avgDuration = totalWorkouts > 0 ? Math.round(totalDuration / totalWorkouts) : 0;

    // Volume per muscle group (total reps * weight)
    const volumeByMuscle = {};
    const exerciseVolumes = {};

    exercises.forEach(ex => {
      const volume = (ex.sets || 0) * (ex.reps || 0) * (ex.weight_kg || 0);
      if (!exerciseVolumes[ex.name]) exerciseVolumes[ex.name] = { totalVolume: 0, count: 0, bestWeight: 0 };
      exerciseVolumes[ex.name].totalVolume += volume;
      exerciseVolumes[ex.name].count++;
      if (ex.weight_kg > exerciseVolumes[ex.name].bestWeight) {
        exerciseVolumes[ex.name].bestWeight = ex.weight_kg;
      }
    });

    // Best lifts (highest weight per exercise)
    const bestLifts = {};
    exercises.forEach(ex => {
      if (!bestLifts[ex.name] || ex.weight_kg > bestLifts[ex.name]) {
        bestLifts[ex.name] = ex.weight_kg;
      }
    });

    // Count workouts by type
    const typeCount = {};
    workouts.forEach(w => {
      typeCount[w.type] = (typeCount[w.type] || 0) + 1;
    });

    // Weekly breakdown
    const weeklyData = [];
    for (let i = 3; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - (i * 7));
      const weekStart = new Date(d.setDate(d.getDate() - d.getDay() + 1));
      const weekEnd = new Date(new Date(weekStart).setDate(weekStart.getDate() + 6));

      const weekWorkouts = workouts.filter(w => {
        const wDate = new Date(w.date);
        return wDate >= weekStart && wDate <= weekEnd;
      });

      weeklyData.push({
        weekStart: weekStart.toISOString().split('T')[0],
        weekEnd: weekEnd.toISOString().split('T')[0],
        workoutCount: weekWorkouts.length,
        totalDuration: weekWorkouts.reduce((sum, w) => sum + (w.duration_min || 0), 0)
      });
    }

    res.json({
      success: true,
      data: {
        period: { days: daysLimit },
        totals: {
          workouts: totalWorkouts,
          duration: totalDuration,
          avgDuration
        },
        typeCount,
        bestLifts,
        exerciseVolumes,
        weeklyData,
        workouts: workouts.map(w => ({
          ...w,
          exercises: exercisesByWorkout[w.id] || []
        }))
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============ ANALYSIS API ============

// GET /analysis/latest - get latest daily, weekly, and training_weekly analysis
app.get('/analysis/latest', (req, res) => {
  try {
    const daily = queryOne("SELECT * FROM analyses WHERE type = 'daily' ORDER BY date DESC LIMIT 1");
    const weekly = queryOne("SELECT * FROM analyses WHERE type = 'weekly' ORDER BY date DESC LIMIT 1");
    const trainingWeekly = queryOne("SELECT * FROM analyses WHERE type = 'training_weekly' ORDER BY date DESC LIMIT 1");


    res.json({
      success: true,
      data: {
        daily: daily ? {
          date: daily.date,
          content: JSON.parse(daily.content),
          score: daily.score,
          created_at: daily.created_at
        } : null,
        weekly: weekly ? {
          date: weekly.date,
          week_start: weekly.week_start,
          content: JSON.parse(weekly.content),
          score: weekly.score,
          created_at: weekly.created_at
        } : null,
        trainingWeekly: trainingWeekly ? {
          date: trainingWeekly.date,
          week_start: trainingWeekly.week_start,
          content: JSON.parse(trainingWeekly.content),
          score: trainingWeekly.score,
          created_at: trainingWeekly.created_at
        } : null
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /analysis - save a new analysis
app.post('/analysis', (req, res) => {
  try {
    const { type, date, week_start, content, score } = req.body;

    if (!type || !date || !content) {
      return res.status(400).json({ success: false, error: 'type, date, and content required' });
    }
    if (!['daily', 'weekly', 'training_weekly'].includes(type)) {
      return res.status(400).json({ success: false, error: 'type must be daily, weekly, or training_weekly' });
    }

    const contentJson = JSON.stringify(content);

    // Upsert
    db.run(`
      INSERT INTO analyses (type, date, week_start, content, score)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(type, date) DO UPDATE SET
        content = excluded.content,
        score = excluded.score,
        created_at = datetime('now')
    `, [type, date, week_start || null, contentJson, score || 0]);

    saveDatabase();

    res.json({ success: true, message: 'Analysis saved' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});



async function startServer() {
  await initDatabase();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🍎 NutriLog Server running on http://localhost:${PORT}`);
    console.log(`📁 Database: ${dbPath}`);
    console.log(`\nEndpoints:`);
    console.log(`  GET    /health              - Health check`);
    console.log(`  GET    /logs                - Get logs (optional: ?date=YYYY-MM-DD, ?since=timestamp)`);
    console.log(`  GET    /logs/:date          - Get logs for date`);
    console.log(`  POST   /logs                - Add entry`);
    console.log(`  POST   /logs/batch          - Add multiple entries`);
    console.log(`  PUT    /logs/:id            - Update entry`);
    console.log(`  DELETE /logs/:id            - Delete entry`);
    console.log(`  DELETE /logs/date/:date     - Delete all entries for date`);
    console.log(`  GET    /profile             - Get profile`);
    console.log(`  PUT    /profile             - Create/update profile`);
    console.log(`  GET    /weight              - Get all weight logs`);
    console.log(`  GET    /weight/:date        - Get weight for date`);
    console.log(`  POST   /weight              - Add weight entry`);
    console.log(`  DELETE /weight/:id          - Delete weight entry`);
    console.log(`  GET    /calculate/tdee       - Calculate TDEE from profile`);
    console.log(`  GET    /calculate/macros    - Calculate macro targets`);
    console.log(`  GET    /stats/week          - Weekly stats with daily breakdown`);
    console.log(`  GET    /favorites           - Get all favorites`);
    console.log(`  POST   /favorites           - Add favorite`);
    console.log(`  DELETE /favorites/:id       - Remove favorite`);
    console.log(`  GET    /sync/last-update    - Get last sync time`);
    console.log(`  POST   /sync/mark           - Mark sync complete`);
    console.log(`  GET    /sync/stats          - Get sync statistics`);
    console.log(`  GET    /analysis/latest     - Get latest daily + weekly analysis`);
    console.log(`  POST   /analysis            - Save new analysis`);
    console.log(`  GET    /workouts            - Get all workouts`);
    console.log(`  GET    /workouts/:id        - Get workout with exercises`);
    console.log(`  POST   /workouts            - Create workout`);
    console.log(`  PUT    /workouts/:id        - Update workout`);
    console.log(`  DELETE /workouts/:id       - Delete workout`);
    console.log(`  POST   /workouts/:id/exercises - Add exercise to workout`);
    console.log(`  PUT    /exercises/:id       - Update exercise`);
    console.log(`  DELETE /exercises/:id      - Delete exercise`);
    console.log(`  GET    /exercises/library   - Get exercise library`);
    console.log(`  POST   /exercises/library   - Add to library`);
    console.log(`  DELETE /exercises/library/:id - Remove from library`);
    console.log(`  GET    /stats/training      - Training statistics`);
    console.log(`\nReady for connections...\n`);
  });
}

startServer().catch(console.error);
