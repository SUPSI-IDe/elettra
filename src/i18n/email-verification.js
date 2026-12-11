const labels = {
  complete: ["Complete registration","Completa la registrazione","Finaliser l’inscription","Registrierung abschließen"],
  invitation: ["Accept invitation","Accetta l’invito","Accepter l’invitation","Einladung annehmen"],
  change: ["Confirm the new email address","Conferma il nuovo indirizzo email","Confirmer la nouvelle adresse e-mail","Neue E-Mail-Adresse bestätigen"],
  confirm: ["Confirm","Conferma","Confirmer","Bestätigen"],
  completed: ["Your account is ready. You can now sign in.","Il tuo account è pronto. Ora puoi accedere.","Votre compte est prêt. Vous pouvez vous connecter.","Ihr Konto ist bereit. Sie können sich jetzt anmelden."],
  validation: ["Check the company, name and password.","Controlla azienda, nome e password.","Vérifiez l’entreprise, le nom et le mot de passe.","Prüfen Sie Unternehmen, Namen und Passwort."],
  limited: ["Too many attempts. Try again later.","Troppi tentativi. Riprova più tardi.","Trop de tentatives. Réessayez plus tard.","Zu viele Versuche. Versuchen Sie es später erneut."],
  change_request: ["Change email address","Cambia indirizzo email","Changer d’adresse e-mail","E-Mail-Adresse ändern"],
  new_email: ["New email address","Nuovo indirizzo email","Nouvelle adresse e-mail","Neue E-Mail-Adresse"],
  pending_change: ["Check your new mailbox to confirm the change. Your current address remains active until confirmation.","Controlla la nuova casella per confermare. L’indirizzo attuale resta attivo fino alla conferma.","Consultez la nouvelle boîte pour confirmer. Votre adresse actuelle reste active jusque-là.","Prüfen Sie das neue Postfach. Ihre bisherige Adresse bleibt bis zur Bestätigung aktiv."],
  reauthenticate: ["Check your current password.","Controlla la password attuale.","Vérifiez le mot de passe actuel.","Prüfen Sie Ihr aktuelles Passwort."],
  first_company: ["First company", "Prima azienda", "Première entreprise", "Erstes Unternehmen"],
  request: ["Send verification link","Invia il link di verifica","Envoyer le lien de vérification","Bestätigungslink senden"],
  receipt: ["Check your email. If this registration can proceed, you will receive a link to review your first company and choose a password within 24 hours.",
    "Controlla la posta. Se la registrazione può proseguire, riceverai un link per confermare la prima azienda e scegliere la password entro 24 ore.",
    "Consultez votre messagerie. Si l’inscription peut aboutir, vous recevrez un lien pour confirmer votre première entreprise et choisir un mot de passe dans les 24 heures.",
    "Prüfen Sie Ihr Postfach. Wenn die Registrierung fortgesetzt werden kann, erhalten Sie einen Link, um innerhalb von 24 Stunden Ihr erstes Unternehmen zu bestätigen und ein Passwort zu wählen."],
  resend: ["Resend registration email","Richiedi di nuovo l’email di registrazione","Renvoyer l’e-mail d’inscription","Registrierungs-E-Mail erneut anfordern"],
  resend_intro: ["Enter the address used for registration. The original expiry still applies.","Inserisci l’indirizzo usato per registrarti. La scadenza del primo link resta valida.","Saisissez l’adresse utilisée lors de l’inscription. La date d’expiration initiale reste valable.","Geben Sie die bei der Registrierung verwendete Adresse ein. Die ursprüngliche Frist gilt weiterhin."],
  unavailable: ["Email verification is temporarily unavailable.","La verifica via email è temporaneamente indisponibile.","La vérification par e-mail est temporairement indisponible.","Die E-Mail-Bestätigung ist vorübergehend nicht verfügbar."],
};
export const verificationTranslations = Object.fromEntries(["en","it","fr","de"].map((lang,i) =>
  [lang,Object.fromEntries(Object.entries(labels).map(([key,values]) => ["verification."+key,values[i]]))]));
