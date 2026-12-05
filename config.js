// Studia settings. The publishable/anon key is public by design; NEVER put the service-role key,
// the Paystack secret key or the Groq key in this file.
const SUPABASE_URL = "https://ncxpncfcwqxqyqhnpjso.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_tYNyejw8em_w7mDEdIXBcQ_TXpbRSJy";

// NOTE: All endpoints now point to the "api" function, followed by the specific route.
const CHAT_URL = SUPABASE_URL + "/functions/v1/api/chat";
const PAYSTACK_INIT_URL = SUPABASE_URL + "/functions/v1/api/paystack-init";
const VERIFY_URL = SUPABASE_URL + "/functions/v1/api/paystack-verify";
const DELETE_ACCOUNT_URL = SUPABASE_URL + "/functions/v1/api/delete-account";

const APP_VERSION = "2.0.0";
const SUPPORT_EMAIL = "supportstudia@gmail.com";
const HELP_URL = "support.html";
const TERMS_URL = "terms.html";
const PRIVACY_URL = "privacy.html";
