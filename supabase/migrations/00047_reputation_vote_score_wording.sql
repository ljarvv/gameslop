-- GAMESLOP migration 47: clarify Reputation achievement wording ("votes" -> "vote score")
--
-- After migration 46, "votes"/"upvotes" = COUNT OF UPVOTES (creator reputation on
-- the board + profile). The Reputation achievements measure a DIFFERENT axis -- a
-- single game's NET vote score (c_best_score = max per-game up-minus-down) -- but
-- their descriptions said "+X votes", colliding with the new meaning. Reword to
-- "+X vote score" so the two vocabularies stay distinct.
--
-- Descriptions ONLY -- metric / threshold / grants are unchanged. The frontend
-- reads descriptions straight from this table (fetchAchievements), so the new text
-- shows as soon as this is applied; no dist redeploy needed for the description.
-- (The matching progress-bar unit "votes" -> "vote score" is a separate one-line
-- change in src/lib/creators.ts that rides the next frontend deploy.)
-- Idempotent: re-running sets the same text.

update public.achievements set description = 'A game reached a +10 vote score.'  where code = 'certified_fresh';
update public.achievements set description = 'A game reached a +25 vote score.'  where code = 'crowd_favorite';
update public.achievements set description = 'A game reached a +75 vote score.'  where code = 'house_favorite';
update public.achievements set description = 'A game reached a +250 vote score.' where code = 'actually_good';
update public.achievements set description = 'A game reached a +500 vote score.' where code = 'hall_of_slop';
