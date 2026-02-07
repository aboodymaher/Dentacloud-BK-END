const express = require("express");
const cors = require("cors");
const sqlite3 = require("sqlite3").verbose();
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

/* ================= SOCKET ================= */
const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

/* ================= MIDDLEWARE ================= */
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

/* ================= DATABASE ================= */
const db = new sqlite3.Database("./database.db", (err) => {
  if (err) console.error(err.message);
  else console.log("SQLite connected");
});

/* ================= TABLES ================= */
db.run(`
  CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    phone TEXT,
    age INTEGER,
    gender TEXT,
    nextAppointment TEXT
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS treatments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    tooth TEXT,
    diagnosis TEXT,
    date TEXT,
    cost INTEGER DEFAULT 0,
    paid INTEGER DEFAULT 0,
    FOREIGN KEY(patient_id) REFERENCES patients(id)
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    treatment_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    date TEXT NOT NULL,
    FOREIGN KEY(treatment_id) REFERENCES treatments(id)
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    treatment_id INTEGER,
    date TEXT NOT NULL,
    time TEXT,
    note TEXT,
    status TEXT DEFAULT 'scheduled',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(patient_id) REFERENCES patients(id),
    FOREIGN KEY(treatment_id) REFERENCES treatments(id)
  )
`);

db.run(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message TEXT NOT NULL,
    role TEXT DEFAULT 'doctor',
    is_read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

/* ================= GET ================= */
app.get("/patients", (req, res) => {
  db.all("SELECT * FROM patients", (err, rows) => {
    if (err) return res.status(500).json(err);
    res.json(rows);
  });
});

app.get("/patients/:id/treatments", (req, res) => {
  db.all(
    "SELECT * FROM treatments WHERE patient_id = ? ORDER BY id DESC",
    [req.params.id],
    (err, rows) => {
      if (err) return res.status(500).json(err);
      res.json(rows);
    }
  );
});

app.get("/treatments/:tid/payments", (req, res) => {
  db.all(
    "SELECT * FROM payments WHERE treatment_id = ? ORDER BY id DESC",
    [req.params.tid],
    (err, rows) => {
      if (err) return res.status(500).json(err);
      res.json(rows);
    }
  );
});

app.get("/appointments/month/:month", (req, res) => {
  db.all(
    `SELECT a.*, p.name AS patient_name
     FROM appointments a
     JOIN patients p ON p.id = a.patient_id
     WHERE strftime('%Y-%m', a.date) = ?
     ORDER BY a.date, a.time`,
    [req.params.month],
    (err, rows) => {
      if (err) return res.status(500).json(err);
      res.json(rows);
    }
  );
});

app.get("/appointments/upcoming", (req, res) => {
  db.all(
    `SELECT a.*, p.name AS patient_name
     FROM appointments a
     JOIN patients p ON p.id = a.patient_id
     WHERE a.date >= date('now')
     ORDER BY a.date, a.time
     LIMIT 5`,
    [],
    (err, rows) => {
      if (err) return res.status(500).json(err);
      res.json(rows);
    }
  );
});

app.get("/notifications", (req, res) => {
  db.all(
    "SELECT * FROM notifications ORDER BY id DESC LIMIT 1",
    [],
    (err, rows) => {
      if (err) return res.status(500).json(err);
      res.json(rows);
    }
  );
});

/* ================= POST ================= */
app.post("/patients", (req, res) => {
  const { name, phone, age, gender } = req.body;
  if (!name || !phone) return res.status(400).json({ error: "Missing data" });

  db.run(
    `INSERT INTO patients (name, phone, age, gender)
     VALUES (?, ?, ?, ?)`,
    [name, phone, age ?? 0, gender ?? "ذكر"],
    function (err) {
      if (err) return res.status(500).json(err);
      res.json({ success: true, id: this.lastID });
      io.emit("patients:changed");
      io.emit("reports:changed");
    }
  );
});

app.post("/patients/:id/treatments", (req, res) => {
  const { type, tooth, diagnosis, date, cost, paid } = req.body;
  if (!type) return res.status(400).json({ error: "type required" });

  db.run(
    `INSERT INTO treatments (patient_id, type, tooth, diagnosis, date, cost, paid)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      req.params.id,
      type,
      tooth ?? "-",
      diagnosis ?? "",
      date ?? new Date().toISOString().split("T")[0],
      cost ?? 0,
      paid ?? 0,
    ],
    function (err) {
      if (err) return res.status(500).json(err);
      res.json({ success: true, id: this.lastID });
      io.emit("treatments:changed");
      io.emit("patients:changed");
      io.emit("reports:changed");
    }
  );
});

app.post("/appointments", (req, res) => {
  const { patient_id, treatment_id, date, time, note } = req.body;
  if (!patient_id || !date)
    return res.status(400).json({ error: "Missing data" });

  db.run(
    `INSERT INTO appointments (patient_id, treatment_id, date, time, note)
     VALUES (?, ?, ?, ?, ?)`,
    [patient_id, treatment_id ?? null, date, time ?? null, note ?? ""],
    function (err) {
      if (err) return res.status(500).json(err);
      res.json({ success: true, id: this.lastID });
      io.emit("appointments:changed");
      io.emit("patients:changed");
    }
  );
});

app.post("/notifications", (req, res) => {
  const { message, role } = req.body;
  if (!message) return res.status(400).json({ error: "message required" });

  db.run(
    `INSERT INTO notifications (message, role)
     VALUES (?, ?)`,
    [message, role ?? "doctor"],
    function (err) {
      if (err) return res.status(500).json(err);
      io.emit("notifications:changed");
      res.json({ success: true, id: this.lastID });
    }
  );
});

/* ================= SERVER ================= */
const PORT = process.env.PORT || 4000;

server.listen(PORT, () => {
  console.log("Backend running on port", PORT);
});
