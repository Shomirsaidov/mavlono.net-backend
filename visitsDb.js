const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

// The visits table holds IP addresses, so it is closed to the public (anon) key.
// Only the service role key can reach it. Visit logging is off until it is set.
const key = process.env.SUPABASE_SERVICE_KEY;

module.exports = key ? createClient(process.env.SUPABASE_URL, key, { auth: { persistSession: false } }) : null;
