import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://hoykjlfblyqltubgmwad.supabase.co";
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhveWtqbGZibHlxbHR1Ymdtd2FkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk1NzgxNzgsImV4cCI6MjA5NTE1NDE3OH0.BQW80K8UvB9kWUAh6yjez05stUoWeJcU3y5p3qPddXc";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON, {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true },
});