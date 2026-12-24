-- Setup rows a fresh database needs: organization, locations, roles, permissions,
-- inventory categories/areas, event types and genres. No staff, products, orders or invoices.
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: event_types; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (2, 'trivia', 'Trivia', 'Hosted trivia night.', '#1D4ED8', '#FFFFFF', 'HelpCircle', NULL, 'recurring', 20, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 13:51:48.790791+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (5, 'sports', 'Sports', 'Game day watch parties and sporting events.', '#15803D', '#FFFFFF', 'Trophy', NULL, 'point_in_time', 50, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 13:51:48.790791+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (12, 'fundraiser', 'Fundraiser', 'Fundraising event benefiting a cause.', '#4D7C0F', '#FFFFFF', 'DollarSign', NULL, 'point_in_time', 120, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 13:51:48.790791+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (3, 'bingo', 'Bingo', 'Bingo night.', '#0F766E', '#FFFFFF', 'Grid3X3', NULL, 'recurring', 30, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (6, 'food-special', 'Food Special', 'Limited-time or recurring food special, e.g. dollar wings every Tuesday.', '#DC2626', '#FFFFFF', 'UtensilsCrossed', NULL, 'recurring', 60, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (7, 'drink-special', 'Drink Special', 'Limited-time or recurring drink special.', '#DB2777', '#FFFFFF', 'Wine', NULL, 'recurring', 70, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (8, 'community-event', 'Community Event', 'Community gatherings and partner events.', '#4F46E5', '#FFFFFF', 'Users', NULL, 'point_in_time', 80, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (11, 'dine-and-donate', 'Dine and Donate', 'A portion of sales is donated to a partner organization.', '#9F1239', '#FFFFFF', 'Heart', NULL, 'point_in_time', 110, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (14, 'happy-hour', 'Happy Hour', 'Recurring happy hour drink and food pricing.', '#A16207', '#FFFFFF', 'Beer', NULL, 'recurring', 15, true, '2026-07-28 13:57:23.138411+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (16, 'workshop', 'Workshop', 'Hands-on classes and make-and-take workshops.', '#7C2D12', '#FFFFFF', 'Hammer', NULL, 'point_in_time', 55, true, '2026-07-28 13:57:23.138411+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (19, 'weekly-specials', 'Weekly Specials', 'Rotating weekly food and drink specials.', '#0284C7', '#FFFFFF', 'Tag', NULL, 'recurring', 85, true, '2026-07-28 13:57:23.138411+00', '2026-07-28 22:37:41.285479+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (1, 'live-music', 'Live Music', 'Live performances by an artist or band.', '#7C3AED', '#FFFFFF', 'Music', 'artists', 'point_in_time', 10, true, '2026-07-28 13:51:48.790791+00', '2026-07-28 22:38:43.004612+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (17, 'comedy-show', 'Comedy Show', 'Stand-up and comedy performances.', '#C026D3', '#FFFFFF', 'Mic', NULL, 'point_in_time', 65, true, '2026-07-28 13:57:23.138411+00', '2026-07-28 22:38:43.004612+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (15, 'brunch', 'Brunch', 'Weekend brunch service.', '#B45309', '#FFFFFF', 'Utensils', NULL, 'point_in_time', 45, true, '2026-07-28 13:57:23.138411+00', '2026-07-28 22:39:51.015197+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (18, 'karaoke-open-mic', 'Karaoke/Open Mic', 'Karaoke and open mic nights.', '#0E7490', '#FFFFFF', 'Mic2', NULL, 'point_in_time', 75, true, '2026-07-28 13:57:23.138411+00', '2026-07-28 22:39:51.015197+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (13, 'general', 'General', 'Anything that does not fit another type.', '#78716C', '#FFFFFF', 'Star', NULL, 'point_in_time', 130, true, '2026-07-28 13:51:48.790791+00', '2026-08-03 00:28:49.602487+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (10, 'closed', 'Closed', 'Closed for the day, e.g. a holiday or maintenance.', '#6B7280', '#FFFFFF', 'XCircle', NULL, 'all_day', 0, true, '2026-07-28 13:51:48.790791+00', '2026-08-03 00:31:26.700454+00');
INSERT INTO public.event_types (id, slug, name, description, color_hex, text_color_hex, icon, detail_table, default_occurrence_type, sort_order, is_active, created_at, updated_at) OVERRIDING SYSTEM VALUE VALUES (9, 'private-event-closed-to-public', 'Private Event (Closed to Public)', 'Private booking. The taproom is not open to the public.', '#334155', '#FFFFFF', 'Lock', NULL, 'point_in_time', 1, true, '2026-07-28 13:51:48.790791+00', '2026-08-03 00:31:54.739617+00');


--
-- Data for Name: genres; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (1, 'acoustic', 'Acoustic', 10, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (2, 'rock', 'Rock', 20, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (3, 'classic-rock', 'Classic Rock', 30, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (4, 'indie', 'Indie', 40, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (5, 'alternative', 'Alternative', 50, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (6, 'jazz', 'Jazz', 60, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (7, 'blues', 'Blues', 70, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (8, 'funk', 'Funk', 80, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (9, 'soul', 'Soul', 90, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (10, 'rnb', 'R&B', 100, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (11, 'country', 'Country', 110, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (12, 'americana', 'Americana', 120, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (13, 'bluegrass', 'Bluegrass', 130, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (14, 'folk', 'Folk', 140, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (15, 'reggae', 'Reggae', 150, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (16, 'rap', 'Rap', 160, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (17, 'hip-hop', 'Hip Hop', 170, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (18, 'pop', 'Pop', 180, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (19, 'punk', 'Punk', 190, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (20, 'metal', 'Metal', 200, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (21, 'electronic', 'Electronic', 210, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (22, 'dj', 'DJ', 220, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (23, 'singer-songwriter', 'Singer-Songwriter', 230, '2026-07-28 13:51:48.790791+00');
INSERT INTO public.genres (id, slug, name, sort_order, created_at) OVERRIDING SYSTEM VALUE VALUES (24, 'cover-band', 'Cover Band', 240, '2026-07-28 13:51:48.790791+00');


--
-- Data for Name: inventory_categories; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.inventory_categories (id, slug, name, default_kind, default_frequency, is_active, created_at, updated_at) VALUES (1, 'food', 'Food and ingredients', 'consumable', 'weekly', true, '2026-12-16 22:43:53.790987+00', '2026-12-16 22:43:53.790987+00');
INSERT INTO public.inventory_categories (id, slug, name, default_kind, default_frequency, is_active, created_at, updated_at) VALUES (2, 'alcoholic', 'Alcoholic beverages', 'consumable', 'weekly', true, '2026-12-16 22:43:53.790987+00', '2026-12-16 22:43:53.790987+00');
INSERT INTO public.inventory_categories (id, slug, name, default_kind, default_frequency, is_active, created_at, updated_at) VALUES (3, 'nonalcoholic', 'Nonalcoholic beverages and mixers', 'consumable', 'weekly', true, '2026-12-16 22:43:53.790987+00', '2026-12-16 22:43:53.790987+00');
INSERT INTO public.inventory_categories (id, slug, name, default_kind, default_frequency, is_active, created_at, updated_at) VALUES (4, 'disposables', 'Disposables and packaging', 'consumable', 'weekly', true, '2026-12-16 22:43:53.790987+00', '2026-12-16 22:43:53.790987+00');
INSERT INTO public.inventory_categories (id, slug, name, default_kind, default_frequency, is_active, created_at, updated_at) VALUES (5, 'cleaning', 'Cleaning and sanitation supplies', 'consumable', 'weekly', true, '2026-12-16 22:43:53.790987+00', '2026-12-16 22:43:53.790987+00');
INSERT INTO public.inventory_categories (id, slug, name, default_kind, default_frequency, is_active, created_at, updated_at) VALUES (6, 'serviceware', 'Reusable serviceware', 'reusable', 'monthly', true, '2026-12-16 22:43:53.790987+00', '2026-12-16 22:43:53.790987+00');
INSERT INTO public.inventory_categories (id, slug, name, default_kind, default_frequency, is_active, created_at, updated_at) VALUES (7, 'tools', 'Kitchen and bar tools', 'reusable', 'monthly', true, '2026-12-16 22:43:53.790987+00', '2026-12-16 22:43:53.790987+00');


--
-- Data for Name: inventory_settings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.inventory_settings (id, match_tolerance_pct, match_tolerance_abs, updated_at, updated_by_email) VALUES (true, 2, 0.50, '2026-12-17 22:39:11.311675+00', NULL);


--
-- Data for Name: inventory_subcategories; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (9, 2, 'Liquor', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'LQ');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (10, 2, 'Wine', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'WN');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (11, 2, 'Canned cocktails', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'RT');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (12, 2, 'Packaged beer', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'BR');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (14, 3, 'Mixers', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'MX');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (15, 3, 'NA beverages', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'NA');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (8, 1, 'Meat', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'MT');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (7, 1, 'Cheese', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'CH');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (6, 1, 'Produce', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'PR');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (5, 1, 'Bread', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'BD');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (4, 1, 'Frozen', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'FR');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (3, 1, 'Sauces', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SC');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (2, 1, 'Oils', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'OL');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (1, 1, 'Seasonings', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SS');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (49, 1, 'Dairy', NULL, true, '2026-12-18 21:09:39.812635+00', '2026-12-19 21:54:54.202085+00', 'DR');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (13, 2, 'Draft beer', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'DB');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (21, 3, 'Soda', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SD');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (20, 3, 'Juice', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'JC');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (19, 3, 'Coffee', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'CF');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (18, 3, 'Tea', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'TE');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (17, 3, 'Syrups', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SY');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (16, 3, 'Purées', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'PE');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (29, 4, 'Napkins', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'NP');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (28, 4, 'Straws', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'ST');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (27, 4, 'Cups', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'CP');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (26, 4, 'Lids', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'LD');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (25, 4, 'Takeout containers', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'TC');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (24, 4, 'Bags', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'BG');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (23, 4, 'Gloves', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'GL');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (22, 4, 'Uncategorized', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'UN');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (35, 5, 'Detergent', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'DT');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (34, 5, 'Sanitizer', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SN');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (33, 5, 'Dish chemicals', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'DC');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (32, 5, 'Soap', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SP');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (31, 5, 'Paper towels', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'PT');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (30, 5, 'Trash bags', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'TB');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (41, 6, 'Silverware', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SL');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (40, 6, 'Plates', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'PL');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (39, 6, 'Bowls', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'BW');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (38, 6, 'Glasses', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'GS');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (37, 6, 'Ramekins', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'RM');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (36, 6, 'Serving trays', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SR');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (48, 7, 'Knives', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'KN');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (47, 7, 'Tongs', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'TN');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (46, 7, 'Cutting boards', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'CB');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (45, 7, 'Shakers', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SH');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (44, 7, 'Jiggers', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'JG');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (43, 7, 'Strainers', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'SA');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (42, 7, 'Pour spouts', NULL, true, '2026-12-16 22:43:53.790987+00', '2026-12-19 21:54:54.202085+00', 'PS');
INSERT INTO public.inventory_subcategories (id, category_id, name, frequency_override, is_active, created_at, updated_at, code) VALUES (50, 1, 'Condiments', NULL, true, '2026-12-19 22:16:28.90391+00', '2026-12-19 22:16:28.90391+00', 'CN');


--
-- Data for Name: organizations; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.organizations (id, name, slug, timezone, created_at, updated_at) VALUES ('084f0a64-b588-4765-9e1a-b939c136e8ac', 'Stubborn Goat Brewing', 'stubborn-goat-brewing', 'America/New_York', '2026-12-24 01:15:30.571078+00', '2026-12-24 01:15:30.571078+00');


--
-- Data for Name: locations; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.locations (id, name, slug, address, is_active, sort_order, created_at, phone, organization_id, timezone) VALUES (1, 'West Grove', 'west-grove', '122 Rosehill Ave
West Grove, PA 19390', true, 1, '2026-12-08 00:03:08.145731+00', '610-679-9017', '084f0a64-b588-4765-9e1a-b939c136e8ac', 'America/New_York');
INSERT INTO public.locations (id, name, slug, address, is_active, sort_order, created_at, phone, organization_id, timezone) VALUES (2, 'Kennett Square', 'kennett-square', '115 N. Broad St.
Kennett Square, PA 19348', false, 2, '2026-12-08 00:03:08.145731+00', '610-679-90178', '084f0a64-b588-4765-9e1a-b939c136e8ac', 'America/New_York');


--
-- Data for Name: staff_permissions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('users.manage', 'Manage users', 'Create user accounts and assign roles.', 1);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('settings.manage', 'Manage global settings', 'Edit locations and other shared configuration.', 2);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('audit.view', 'View change history', 'See who changed what, and when.', 3);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('inventory.count', 'Create and submit inventories', 'Start, count, and submit inventories.', 4);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('inventory.manage', 'Manage vendors and products', 'Manage vendors, products, and par levels, and discard inventories.', 5);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('orders.manage', 'Manage orders', 'View orders and update open orders as products are received.', 6);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('events.manage', 'Manage events', 'View, create, and edit events, artists, and event types.', 7);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('inventory.adjust', 'Correct inventory', 'Record stock corrections and condition changes, and finalize counts with flagged discrepancies.', 8);
INSERT INTO public.staff_permissions (key, label, description, sort_order) VALUES ('invoices.pay', 'Record invoice payments', 'Mark invoices scheduled, paid, or void and record payments.', 9);


--
-- Data for Name: staff_roles; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.staff_roles (key, name, description, grants_all, sort_order, organization_id, source, is_archived, needs_review, updated_at) VALUES ('system_admin', 'System Administrator', 'All permissions, including user management and global settings.', true, 1, '084f0a64-b588-4765-9e1a-b939c136e8ac', 'system', false, false, '2026-12-24 01:15:30.571078+00');
INSERT INTO public.staff_roles (key, name, description, grants_all, sort_order, organization_id, source, is_archived, needs_review, updated_at) VALUES ('inventory_submitter', 'Inventory Submitter', 'Create and submit new inventories.', false, 2, '084f0a64-b588-4765-9e1a-b939c136e8ac', 'system', false, false, '2026-12-24 01:15:30.571078+00');
INSERT INTO public.staff_roles (key, name, description, grants_all, sort_order, organization_id, source, is_archived, needs_review, updated_at) VALUES ('inventory_manager', 'Inventory Manager', 'Everything an Inventory Submitter can do, plus managing vendors, products, and par levels.', false, 3, '084f0a64-b588-4765-9e1a-b939c136e8ac', 'system', false, false, '2026-12-24 01:15:30.571078+00');
INSERT INTO public.staff_roles (key, name, description, grants_all, sort_order, organization_id, source, is_archived, needs_review, updated_at) VALUES ('ordering_manager', 'Ordering Manager', 'View orders and update open orders as products are received.', false, 4, '084f0a64-b588-4765-9e1a-b939c136e8ac', 'system', false, false, '2026-12-24 01:15:30.571078+00');
INSERT INTO public.staff_roles (key, name, description, grants_all, sort_order, organization_id, source, is_archived, needs_review, updated_at) VALUES ('event_manager', 'Event Manager', 'View, create, and edit events, artists, and event types.', false, 5, '084f0a64-b588-4765-9e1a-b939c136e8ac', 'system', false, false, '2026-12-24 01:15:30.571078+00');


--
-- Data for Name: staff_role_permissions; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.staff_role_permissions (role_key, permission_key) VALUES ('inventory_submitter', 'inventory.count');
INSERT INTO public.staff_role_permissions (role_key, permission_key) VALUES ('inventory_manager', 'inventory.count');
INSERT INTO public.staff_role_permissions (role_key, permission_key) VALUES ('inventory_manager', 'inventory.manage');
INSERT INTO public.staff_role_permissions (role_key, permission_key) VALUES ('ordering_manager', 'orders.manage');
INSERT INTO public.staff_role_permissions (role_key, permission_key) VALUES ('event_manager', 'events.manage');
INSERT INTO public.staff_role_permissions (role_key, permission_key) VALUES ('inventory_manager', 'inventory.adjust');


--
-- Data for Name: storage_areas; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('f92a79e4-66d3-4035-8676-d0dc42b35049', 1, 'Bar', 'bar', 1, true, '2026-12-16 22:43:53.790987+00', '2026-12-22 15:55:12.90998+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('177bc1d1-8d10-4696-88c7-4c810e41955e', 1, 'Kitchen Freezer', 'freezer', 4, true, '2026-12-16 22:43:53.790987+00', '2026-12-22 15:55:12.914318+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('951ba201-931c-4ff1-8e34-46f7bfc419c5', 1, 'Dry Storage Freezer', 'storage', 9, true, '2026-12-19 23:21:52.014649+00', '2026-12-22 15:55:12.932787+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('472ef001-a965-4c9f-addc-d704bd77e476', 1, 'Kitchen Undercounter Fridge', 'storage', 7, true, '2026-12-19 23:20:32.399809+00', '2026-12-22 15:55:12.946836+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('0d805376-8bea-46d3-b9a4-4cdf1680a928', 1, 'Kitchen Fridge', 'kitchen', 5, true, '2026-12-16 22:43:53.790987+00', '2026-12-22 15:55:12.942036+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('4b622098-dd72-494f-8785-fad6e4507fbf', 1, 'Kitchen Cold Bane', 'storage', 6, true, '2026-12-19 23:20:15.653559+00', '2026-12-22 15:55:12.967992+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('1659b8f0-694a-4e3a-92d2-38f4f4dcb8e5', 1, 'Liquor Cabinet', 'storage', 10, true, '2026-12-19 23:23:11.470312+00', '2026-12-22 16:36:22.17352+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('32ecfa9f-b645-42c3-8445-266188b91231', 1, 'Cold Room', 'walk_in', 9, true, '2026-12-16 22:43:53.790987+00', '2026-12-22 16:36:23.387441+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('0011f274-8c40-4678-ab61-e194db52b592', 1, 'Dry Storage', 'dry', 2, true, '2026-12-16 22:43:53.790987+00', '2026-12-22 16:36:27.514858+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('7c211393-fcb1-4dd0-aba9-2f1d64a12fda', 1, 'Grain Storage / Gas Room', 'dry', 11, true, '2026-12-22 17:29:55.998544+00', '2026-12-22 17:29:55.937+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('6d43e31b-c794-4688-a0e5-469386b02802', 1, 'Prep Room Freezer', 'freezer', 12, true, '2026-12-23 00:05:57.24291+00', '2026-12-23 00:05:57.026+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('68b88f0f-a442-4e9c-b5d8-fbaea887da0b', 1, 'Prep Room Fridge', 'storage', 13, true, '2026-12-23 00:06:04.855369+00', '2026-12-23 00:06:04.783+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('b40468ff-e4e1-4d20-9dc0-cb3912c9efb1', 1, 'Cleaning Storage', 'cleaning', 7, true, '2026-12-16 22:43:53.790987+00', '2026-12-23 00:06:12.221621+00');
INSERT INTO public.storage_areas (id, location_id, name, area_type, sort_order, is_active, created_at, updated_at) VALUES ('44d7a120-cb5a-429b-aa44-63d31b9573d6', 1, 'Prep Room Cold Bane', 'storage', 14, true, '2026-12-23 00:06:28.820023+00', '2026-12-23 00:06:28.625+00');


--
-- Name: event_types_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.event_types_id_seq', 22, true);


--
-- Name: genres_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.genres_id_seq', 24, true);


--
-- Name: inventory_categories_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.inventory_categories_id_seq', 7, true);


--
-- Name: inventory_subcategories_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.inventory_subcategories_id_seq', 50, true);


--
-- Name: locations_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.locations_id_seq', 2, true);


--
-- PostgreSQL database dump complete
--


