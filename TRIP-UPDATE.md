# Update: Trip planner with "Where to?"

This zip replaces the earlier trip update. Your `shared/config.js` is not included, so your keys stay.

1. Supabase > SQL Editor > New query:
   - If you have NOT run trip.sql yet: run `supabase/trip.sql`.
   - If you ALREADY ran trip.sql from the first update: run `supabase/trip-v2.sql` instead.
2. Copy these files into your `topu` folder, replacing the old ones.
3. Redeploy the notify function:
   npx supabase functions deploy notify --use-api
4. Push:
   git add .
   git commit -m "Trip planner: decide where together"
   git push
5. Wait a minute, then close both apps fully and open them again (twice if the Trip tab hasn't changed yet).
