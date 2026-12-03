// Studia settings. The anon key is public by design; NEVER put the service-role key,
// the Paystack secret key or the Groq key in this file.
const SUPABASE_URL = "https://ncxpncfcwqxqyqhnpjso.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5jeHBuY2Zjd3F4cXlxaG5wanNvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIxOTA5NTEsImV4cCI6MjEwNzc2Njk1MX0.AbslVTeQZipUaWSifVL00ldWNCAnmf1BmUO93i18CM";
const CHAT_URL = SUPABASE_URL + "/functions/v1/chat";
const PAYSTACK_INIT_URL = SUPABASE_URL + "/functions/v1/paystack-init";
const VERIFY_URL = SUPABASE_URL + "/functions/v1/paystack-verify";
const DELETE_ACCOUNT_URL = SUPABASE_URL + "/functions/v1/delete-account";
const APP_VERSION = "2.0.0";
const SUPPORT_EMAIL = "supportstudia@gmail.com";
const HELP_URL = "support.html";
const TERMS_URL = "terms.html";
const PRIVACY_URL = "privacy.html";
