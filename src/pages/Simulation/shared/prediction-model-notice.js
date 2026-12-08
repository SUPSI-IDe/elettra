import { t } from "../../../i18n";
import "./prediction-model-notice.css";

export function createPredictionModelNotice(section) {
  const notice = section.querySelector('[data-role="prediction-model-notice"]');
  if (!notice) return () => {};
  const message = notice.querySelector('[data-role="prediction-model-message"]');
  const button = notice.querySelector('[data-action="copy-current-model"]');
  const feedback = notice.querySelector('[data-role="prediction-model-feedback"]');
  let generation = 0;

  return (status, onCopy) => {
    const version = ++generation;
    const show = ["historical_g2", "historical", "mixed", "unknown"].includes(status);
    notice.hidden = !show;
    message.hidden = !show;
    feedback.hidden = true;
    button.hidden = !onCopy;
    button.disabled = false;
    button.onclick = null;
    if (!show) return;

    message.dataset.i18n = `simulation.prediction_model_${status}`;
    message.textContent = t(message.dataset.i18n);
    if (!onCopy) return;

    button.onclick = async () => {
      button.disabled = true;
      feedback.hidden = true;
      try {
        await onCopy();
      } catch (error) {
        if (version !== generation) return;
        feedback.dataset.i18n = error?.translationKey ?? "simulation.duplicate_load_failed";
        feedback.textContent = t(feedback.dataset.i18n);
        feedback.hidden = false;
      } finally {
        if (version === generation) button.disabled = false;
      }
    };
  };
}
