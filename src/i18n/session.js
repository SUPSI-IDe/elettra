const messages = {
  "supervision.title": ["Supervision", "Supervisione", "Supervision", "Aufsicht"],
  "supervision.logo_label": ["ELETTRA supervision", "Supervisione ELETTRA", "Supervision ELETTRA", "ELETTRA Aufsicht"],
  "supervision.read_only": ["Read-only access", "Accesso in sola lettura", "Accès en lecture seule", "Lesezugriff"],
  "supervision.intro": ["Your supervisor account can inspect saved work across all agencies.", "Il tuo account supervisore può consultare i lavori salvati di tutte le agenzie.", "Votre compte de supervision peut consulter les travaux enregistrés de toutes les agences.", "Ihr Aufsichtskonto kann gespeicherte Arbeiten aller Agenturen einsehen."],
  "supervision.access_title": ["Supervisor workspace", "Area supervisore", "Espace de supervision", "Aufsichtsbereich"],
  "supervision.access_description": ["Consultation preserves other users’ work. Editing, deletion and recalculation are unavailable in this workspace.", "La consultazione preserva il lavoro degli altri utenti. In questa area non sono disponibili modifiche, cancellazioni o ricalcoli.", "La consultation préserve le travail des autres utilisateurs. Cet espace ne permet pas de modifier, supprimer ou recalculer les travaux.", "Die Einsichtnahme bewahrt die Arbeit anderer Benutzer. Bearbeiten, Löschen und Neuberechnen sind in diesem Bereich nicht verfügbar."],
  "session.role.supervisor": ["Supervisor", "Supervisore", "Superviseur", "Aufsicht"],
  "session.role.admin": ["Administrator", "Amministratore", "Administrateur", "Administration"],
  "session.role.analyst": ["Analyst", "Analista", "Analyste", "Analyse"],
  "session.role.viewer": ["Viewer", "Lettore", "Lecteur", "Lesezugriff"],
  "session.unavailable_title": ["Unable to verify access", "Impossibile verificare l’accesso", "Impossible de vérifier l’accès", "Zugriff kann nicht überprüft werden"],
  "session.unavailable_description": ["Your account could not be verified. Retry to open your workspace.", "Non è stato possibile verificare il tuo account. Riprova per aprire la tua area di lavoro.", "Votre compte n’a pas pu être vérifié. Réessayez pour ouvrir votre espace de travail.", "Ihr Konto konnte nicht überprüft werden. Versuchen Sie es erneut, um Ihren Arbeitsbereich zu öffnen."],
  "session.retry": ["Retry", "Riprova", "Réessayer", "Erneut versuchen"],
  "session.expired": ["Your session has ended. Sign in again to continue.", "La sessione è terminata. Accedi di nuovo per continuare.", "Votre session est terminée. Reconnectez-vous pour continuer.", "Ihre Sitzung ist beendet. Melden Sie sich erneut an, um fortzufahren."],
  "session.email_changed": ["Your email has been updated. Sign in again with the new address.", "L’indirizzo email è stato aggiornato. Accedi di nuovo con il nuovo indirizzo.", "Votre adresse e-mail a été mise à jour. Reconnectez-vous avec la nouvelle adresse.", "Ihre E-Mail-Adresse wurde aktualisiert. Melden Sie sich mit der neuen Adresse erneut an."],
  "session.password_changed": ["Your password has been updated. Sign in again with the new password.", "La password è stata aggiornata. Accedi di nuovo con la nuova password.", "Votre mot de passe a été mis à jour. Reconnectez-vous avec le nouveau mot de passe.", "Ihr Passwort wurde aktualisiert. Melden Sie sich mit dem neuen Passwort erneut an."],
  "session.logout_unconfirmed": ["You are signed out on this browser. Session closure could not be confirmed; other devices remain independent.", "Sei uscito da questo browser. Non è stato possibile confermare la chiusura della sessione; gli altri dispositivi restano indipendenti.", "Vous êtes déconnecté de ce navigateur. La fermeture de la session n’a pas pu être confirmée ; les autres appareils restent indépendants.", "Sie sind in diesem Browser abgemeldet. Das Beenden der Sitzung konnte nicht bestätigt werden; andere Geräte bleiben unabhängig."],
};

export const sessionTranslations = Object.fromEntries(["en", "it", "fr", "de"].map((lang, index) => [lang,
  Object.fromEntries(Object.entries(messages).map(([key, values]) => [key, values[index]])),
]));
