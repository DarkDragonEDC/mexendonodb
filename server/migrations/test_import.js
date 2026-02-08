import { GameManager } from '../GameManager.js';
console.log('GameManager imported successfully');
import { createClient } from '@supabase/supabase-js';
console.log('Supabase imported successfully');
import dotenv from 'dotenv';
dotenv.config({ path: 'server/.env' });
console.log('Dotenv configured');
process.exit(0);
