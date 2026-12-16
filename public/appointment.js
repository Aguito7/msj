const form = document.querySelector("#appointment-form");
const dateInput = document.querySelector("#date");
const timeInput = document.querySelector("#time");
const submitButton = document.querySelector("#submit-button");
const status = document.querySelector("#form-status");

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

    status.dataset.state = "success";
    status.textContent = "Turno confirmado. Te enviamos un correo con los detalles.";
    form.reset();
    updateDateLimits();
  } catch (error) {
    status.dataset.state = "error";
    status.textContent = error.message || "No pudimos enviar el formulario. Intentá nuevamente más tarde.";
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Solicitar y confirmar turno";
  }
});
