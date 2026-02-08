
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
dotenv.config({ path: './server/.env' });

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;

if (!URL || !KEY) {
    console.error("Missing credentials");
    process.exit(1);
}

const supabase = createClient(URL, KEY);

async function listChars() {
    console.log("Listing characters_v2...");
    const { data, error } = await supabase.from('characters_v2').select('id, name, user_id');
    if (error) console.error(error);
    else console.table(data);
}

listChars();
