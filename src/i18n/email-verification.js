const labels = {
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
