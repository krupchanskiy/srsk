-- 907: Связь room_cleanings → rooms (в базе её не было — страница «Уборка» молча не видела
-- ручных уборок и смены белья: запрос rooms(...) падал PGRST200). Сирот нет (проверено 18.12).
ALTER TABLE room_cleanings
    ADD CONSTRAINT room_cleanings_room_id_fkey FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE;
