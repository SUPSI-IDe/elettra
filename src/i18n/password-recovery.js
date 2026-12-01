const rows = {
  forgot: ["Forgot your password?", "Password dimenticata?", "Mot de passe oublié ?", "Passwort vergessen?"],
  title: ["Recover your password", "Recupera la password", "Récupérer votre mot de passe", "Passwort wiederherstellen"],
  intro: ["Enter your account email. We will send you a link valid for 15 minutes.", "Inserisci l’email del tuo account. Ti invieremo un link valido per 15 minuti.", "Saisissez l’adresse de votre compte. Le lien sera valable 15 minutes.", "Geben Sie die E-Mail-Adresse Ihres Kontos ein. Der Link ist 15 Minuten gültig."],
  send: ["Send recovery link", "Invia il link", "Envoyer le lien", "Link senden"],
  accepted: ["If the address is registered, you will receive an email with instructions. Check your spam folder too.", "Se l’indirizzo è registrato, riceverai un’email con le istruzioni. Controlla anche la posta indesiderata.", "Si l’adresse est enregistrée, vous recevrez un e-mail avec les instructions. Vérifiez aussi les indésirables.", "Falls die Adresse registriert ist, erhalten Sie eine E-Mail mit Anweisungen. Prüfen Sie auch den Spam-Ordner."],
  sign_in: ["Back to sign in", "Torna all’accesso", "Retour à la connexion", "Zur Anmeldung"],
  unavailable: ["Password recovery is temporarily unavailable. Try again later or contact your administrator.", "Il recupero password è temporaneamente indisponibile. Riprova più tardi o contatta l’amministratore.", "La récupération est temporairement indisponible. Réessayez plus tard ou contactez l’administrateur.", "Die Passwortwiederherstellung ist vorübergehend nicht verfügbar. Versuchen Sie es später oder kontaktieren Sie die Administration."],
  retry: ["Try again", "Riprova", "Réessayer", "Erneut versuchen"],
  quota: ["Please wait {seconds} seconds before trying again.", "Attendi {seconds} secondi prima di riprovare.", "Veuillez patienter {seconds} secondes avant de réessayer.", "Bitte warten Sie {seconds} Sekunden, bevor Sie es erneut versuchen."],
  error: ["Unable to complete the request. Please try again.", "Impossibile completare la richiesta. Riprova.", "Impossible de terminer la demande. Réessayez.", "Die Anfrage konnte nicht abgeschlossen werden. Bitte versuchen Sie es erneut."],
};
export const recoveryTranslations = Object.fromEntries(["en", "it", "fr", "de"].map((lang, index) =>
  [lang, Object.fromEntries(Object.entries(rows).map(([key, values]) => [`recovery.${key}`, values[index]]))]));
