const form = document.querySelector("#appointment-form");
const dateInput = document.querySelector("#date");
const timeInput = document.querySelector("#time");
const submitButton = document.querySelector("#submit-button");
const status = document.querySelector("#form-status");
const intro = document.querySelector("#intro");
const formCard = document.querySelector("#form-card");
const confirmation = document.querySelector("#confirmation");
const confirmationTitle = document.querySelector("#confirmation-title");
const pageFooter = document.querySelector("#page-footer");
const newAppointmentLink = document.querySelector("#new-appointment");

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function updateDateLimits() {
  const now = new Date();
  dateInput.min = localDateString(now);
  if (dateInput.value === dateInput.min) {
    timeInput.min = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  } else {
    timeInput.removeAttribute("min");
  }
}

dateInput.addEventListener("change", updateDateLimits);
updateDateLimits();

newAppointmentLink.addEventListener("click", (event) => {
  if (confirmation.hidden) return;

  event.preventDefault();
  confirmation.hidden = true;
  intro.hidden = false;
  formCard.hidden = false;
  pageFooter.hidden = false;
  status.textContent = "";
  status.dataset.state = "";
  form.reset();
  updateDateLimits();
  document.querySelector("#firstName").focus();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  status.textContent = "";
  status.dataset.state = "";
  updateDateLimits();

  if (!form.reportValidity()) return;

  submitButton.disabled = true;
  submitButton.textContent = "Enviando...";

  try {
    const response = await fetch("/api/appointments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "No se pudo enviar la solicitud.");
    }

    form.reset();
    updateDateLimits();
    status.textContent = "";
    intro.hidden = true;
    formCard.hidden = true;
    pageFooter.hidden = true;
    confirmation.hidden = false;
    confirmationTitle.focus();
  } catch (error) {
    status.dataset.state = "error";
    status.textContent = error.message || "No pudimos enviar el formulario. Intentá nuevamente más tarde.";
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Solicitar y confirmar turno";
  }
});
