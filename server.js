require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const nodemailer = require("nodemailer");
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

function buildMailer() {
  const required = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "OWNER_EMAIL"];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) {
    return { error: `Falta configurar: ${missing.join(", ")}.` };
  }

  const smtpPort = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    return { error: "SMTP_PORT debe ser un puerto válido." };
  }

  return {
    mailer: nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: smtpPort,
      secure: process.env.SMTP_SECURE === "true",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    })
  };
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

  const { mailer, error: configurationError } = buildMailer();
  if (!mailer) {
    console.error(`Correo no configurado: ${configurationError}`);
    return res.status(503).json({
      error: "El envío de correos todavía no está configurado. No se confirmó el turno."
    });
  }

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  const dateLabel = new Intl.DateTimeFormat("es-AR", {
    dateStyle: "long",
    timeZone: "UTC"
  }).format(new Date(`${appointment.date}T12:00:00.000Z`));
  const patientName = `${appointment.firstName} ${appointment.lastName}`;

  try {
    await mailer.sendMail({
      from,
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

    await mailer.sendMail({
      from,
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
