// Checks that the .env database settings work:  node test-db.js
require('dotenv').config();
const supabase = require('./db');

console.log('URL:', process.env.SUPABASE_URL);
console.log('Key:', process.env.SUPABASE_SERVICE_KEY ? 'service role key' : 'anon key (cannot read data when row level security is on)');

async function test() {
    const { count, error } = await supabase.from('poems').select('id', { count: 'exact', head: true });
    if (error) {
        console.error('Failed:', error.message);
        process.exit(1);
    }
    if (!process.env.SUPABASE_SERVICE_KEY) {
        console.error('Set SUPABASE_SERVICE_KEY in .env: with row level security on, the anon key sees 0 rows even when poems exist.');
        process.exit(1);
    }
    console.log(`Success! ${count} poems in the database.`);
}

test();
