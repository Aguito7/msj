require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const path = require("path");
const { rateLimit } = require("express-rate-limit");

const app = express();
const port = Number(process.env.PORT || 3000);
const timeZone = process.env.APP_TIME_ZONE || "America/Argentina/Buenos_Aires";

app.use(helmet());
app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "public"), { index: false, dotfiles: "deny" }));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "code.html"));
});

const appointmentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Se alcanzó el límite de solicitudes. Intentá nuevamente más tarde." }
});

function isValidDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function currentDateAndTime() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`
  };
}

function validFutureAppointment(date, time) {
  const now = currentDateAndTime();
  return date > now.date || (date === now.date && time > now.time);
}

function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function gmailConfiguration() {
  const required = [
    "GMAIL_USER",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
    "OWNER_EMAIL"
  ];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) {
    return { error: `Falta configurar: ${missing.join(", ")}.` };
  }

  return {
    config: {
      sender: process.env.GMAIL_USER,
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      refreshToken: process.env.GOOGLE_REFRESH_TOKEN
    }
  };
}

async function getGmailAccessToken(config) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: "refresh_token"
    })
  });

  if (!response.ok) {
    throw new Error(`Google OAuth rechazó la renovación del token (HTTP ${response.status}).`);
  }

  const result = await response.json();
  if (typeof result.access_token !== "string" || !result.access_token) {
    throw new Error("Google OAuth no devolvió un token de acceso válido.");
  }

  return result.access_token;
}

async function sendGmail(accessToken, sender, { to, replyTo, subject, text }) {
  const headers = [
    `From: ${sender}`,
    `To: ${to}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64"
  ];
  const encodedBody = Buffer.from(text, "utf8").toString("base64");
  const wrappedBody = encodedBody.match(/.{1,76}/g)?.join("\r\n") || "";
  const mimeMessage = [...headers, "", wrappedBody].join("\r\n");
  const rawMessage = Buffer.from(mimeMessage, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ raw: rawMessage })
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Gmail API rechazó el envío (HTTP ${response.status}): ${details.slice(0, 500)}`);
  }
}

app.post("/api/appointments", appointmentLimiter, async (req, res) => {
  const appointment = {
    firstName: cleanText(req.body.firstName, 80),
    lastName: cleanText(req.body.lastName, 80),
    email: cleanText(req.body.email, 254),
    insurance: cleanText(req.body.insurance, 120),
    specialist: cleanText(req.body.specialist, 120),
    date: cleanText(req.body.date, 10),
    time: cleanText(req.body.time, 5)
  };

  const emailIsValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(appointment.email);
  const timeIsValid = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(appointment.time);
  const missingRequired = ["firstName", "lastName", "insurance", "specialist"]
    .some((key) => !appointment[key]);

  if (
    missingRequired
    || !emailIsValid
    || !isValidDate(appointment.date)
    || !timeIsValid
    || !validFutureAppointment(appointment.date, appointment.time)
  ) {
    return res.status(400).json({
      error: "Revisá los datos: completá todos los campos y elegí un día y horario futuros válidos."
    });
  }

  const { config, error: configurationError } = gmailConfiguration();
  if (!config) {
    console.error(`Correo no configurado: ${configurationError}`);
    return res.status(503).json({
      error: "El envío de correos todavía no está configurado. No se confirmó el turno."
    });
  }

  const dateLabel = new Intl.DateTimeFormat("es-AR", {
    dateStyle: "long",
    timeZone: "UTC"
  }).format(new Date(`${appointment.date}T12:00:00.000Z`));
  const patientName = `${appointment.firstName} ${appointment.lastName}`;

  try {
    const accessToken = await getGmailAccessToken(config);
    await sendGmail(accessToken, config.sender, {
      to: appointment.email,
      subject: "Confirmación de tu turno",
      text: [
        `Hola ${appointment.firstName}:`,
        "",
        "Tu turno quedó confirmado con estos datos:",
        `Especialista: ${appointment.specialist}`,
        `Día: ${dateLabel}`,
        `Horario: ${appointment.time}`,
        "",
        "Si necesitás modificarlo, comunicate directamente con el consultorio."
      ].join("\n")
    });

    await sendGmail(accessToken, config.sender, {
      to: process.env.OWNER_EMAIL,
      replyTo: appointment.email,
      subject: `Nuevo turno confirmado: ${patientName}`,
      text: [
        "Se confirmó un turno nuevo.",
        "",
        `Nombre y apellido: ${patientName}`,
        `Correo electrónico: ${appointment.email}`,
        `Obra social: ${appointment.insurance}`,
        `Especialista: ${appointment.specialist}`,
        `Día: ${dateLabel}`,
        `Horario: ${appointment.time}`
      ].join("\n")
    });

    return res.status(201).json({ message: "Turno confirmado y correos enviados." });
  } catch (error) {
    console.error("No se pudieron enviar los correos de confirmación.", error);
    return res.status(502).json({
      error: "No pudimos completar el envío de los correos. El turno no se confirmó; intentá nuevamente o comunicate con el consultorio."
    });
  }
});

app.use((error, req, res, next) => {
  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ error: "El formulario no se pudo leer. Revisá los datos e intentá nuevamente." });
  }
  console.error("Error inesperado en el servidor.", error);
  return res.status(500).json({ error: "Ocurrió un error interno. Intentá nuevamente más tarde." });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Sitio disponible en http://localhost:${port}`);
});
