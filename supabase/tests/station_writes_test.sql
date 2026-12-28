-- Run as postgres on a disposable local database after migrations.
BEGIN;
SET LOCAL plpgsql.check_asserts = on;

DO $$
DECLARE
	owner_id uuid := gen_random_uuid();
	member_id uuid := gen_random_uuid();
	missing_id uuid := gen_random_uuid();
	owned uuid;
	other uuid;
	legacy uuid;
	stmt text;
	n integer;
BEGIN
	INSERT INTO auth.users (id) VALUES (owner_id), (member_id), (missing_id);
	-- Also works on a seeded database with an existing admin.
	IF NOT EXISTS (SELECT FROM public.profiles WHERE id = owner_id AND role = 'admin') THEN
		DELETE FROM public.profiles WHERE id = owner_id;
		INSERT INTO public.profiles (id, callsign, role) VALUES (owner_id, 'TEST1', 'admin');
	END IF;
	DELETE FROM public.profiles WHERE id = missing_id;
	INSERT INTO public.qsos (profile_id, callsign, band, time_on)
	VALUES (member_id, 'TEST2', '20m', now()) RETURNING id INTO other;
	INSERT INTO public.equipment (profile_id, name) VALUES (member_id, 'legacy');
	INSERT INTO public.qsl_cards (qso_id, method) VALUES (other, 'paper');

	SET LOCAL ROLE authenticated;
	PERFORM set_config('request.jwt.claim.sub', missing_id::text, true);
	BEGIN
		INSERT INTO public.profiles (id, callsign, role) VALUES (missing_id, 'TEST3', 'admin');
		RAISE EXCEPTION 'profile insert elevated role';
	EXCEPTION WHEN insufficient_privilege THEN NULL;
	END;
	INSERT INTO public.profiles (id, callsign) VALUES (missing_id, 'TEST3');
	PERFORM set_config('request.jwt.claim.sub', member_id::text, true);
	BEGIN
		UPDATE public.profiles SET role = 'admin' WHERE id = member_id;
	EXCEPTION WHEN raise_exception THEN
		IF SQLERRM <> 'Only admins can change roles' THEN RAISE; END IF;
	END;
	ASSERT (SELECT role FROM public.profiles WHERE id = member_id) = 'user';

	-- A member on their own records and an admin on someone else's records.
	FOREACH legacy IN ARRAY ARRAY[member_id, owner_id] LOOP
		PERFORM set_config('request.jwt.claim.sub', legacy::text, true);
		FOREACH stmt IN ARRAY ARRAY[
			'INSERT INTO public.qsos(profile_id,callsign,time_on,band) VALUES ($1,''TEST4'',now(),''40m'')',
			'INSERT INTO public.equipment(profile_id,name) VALUES ($1,''blocked'')',
			'INSERT INTO public.qsl_cards(qso_id,method) VALUES ($2,''lotw'')',
			'UPDATE public.qsos SET comment = ''blocked'' WHERE id = $2',
			'UPDATE public.equipment SET name = ''blocked'' WHERE profile_id = $1',
			'UPDATE public.qsl_cards SET notes = ''blocked'' WHERE qso_id = $2',
			'DELETE FROM public.qsl_cards WHERE qso_id = $2',
			'DELETE FROM public.equipment WHERE profile_id = $1',
			'DELETE FROM public.qsos WHERE id = $2'
		] LOOP
			BEGIN
				EXECUTE stmt USING member_id, other;
				GET DIAGNOSTICS n = ROW_COUNT;
				ASSERT n = 0, stmt;
			EXCEPTION WHEN insufficient_privilege THEN NULL;
			END;
		END LOOP;
	END LOOP;

	BEGIN
		INSERT INTO public.qsos(profile_id,callsign,band,time_on,time_off)
		VALUES (owner_id,'TEST5','20m',now(),now() - interval '1 second');
		RAISE EXCEPTION 'negative duration accepted';
	EXCEPTION WHEN check_violation THEN NULL;
	END;
	INSERT INTO public.equipment(profile_id,name) VALUES (owner_id,'rig');
	INSERT INTO public.qsos(profile_id,callsign,band,time_on,time_off,lotw_qsl_sent)
	VALUES (owner_id,'TEST6','20m',now(),now(),'I') RETURNING id INTO owned;
	BEGIN
		UPDATE public.qsos SET time_on = time_on + interval '1 second' WHERE id = owned;
		RAISE EXCEPTION 'invalid time edit accepted';
	EXCEPTION WHEN check_violation THEN NULL;
	END;
	UPDATE public.qsl_cards SET received_status = 'confirmed' WHERE qso_id = owned;
	UPDATE public.qsos SET lotw_qsl_sent = 'Y', eqsl_qsl_rcvd = 'I' WHERE id = owned;
	ASSERT (SELECT received_status FROM public.qsl_cards WHERE qso_id = owned AND method = 'lotw') = 'confirmed';
	ASSERT (SELECT eqsl_qsl_rcvd FROM public.qsos WHERE id = owned) = 'I';
	INSERT INTO public.qsl_cards(qso_id,method,sent_status,received_status)
	VALUES (owned,'paper','invalid','invalid');
	UPDATE public.qsos SET qsl_sent_via = 'B' WHERE id = owned;
	ASSERT (SELECT qsl_sent = 'I' AND qsl_rcvd = 'I' FROM public.qsos WHERE id = owned);
	ASSERT public.issue_qso_verification_code(owned,'ABC12345') = 'ABC12345';
	INSERT INTO public.qsos(profile_id,callsign,band,time_on)
	VALUES (owner_id,'TEST7','40m',now()) RETURNING id INTO legacy;
	ASSERT public.issue_qso_verification_code(legacy,'ABC12346') = 'ABC12346';

	PERFORM set_config('request.jwt.claim.sub', member_id::text, true);
	ASSERT public.get_admin_qso_verification_code(owned) IS NULL;
	ASSERT (SELECT NOT already_verified FROM public.confirm_qso_by_code('ABC12345'));
	PERFORM set_config('request.jwt.claim.sub', '', true);
	SET LOCAL ROLE anon;
	BEGIN
		UPDATE public.qsos SET comment = 'blocked' WHERE id = owned;
		ASSERT NOT FOUND;
	EXCEPTION WHEN insufficient_privilege THEN NULL;
	END;
	ASSERT (SELECT NOT already_verified FROM public.confirm_qso_by_code('ABC12346'));
	ASSERT (SELECT already_verified FROM public.confirm_qso_by_code('ABC12345'));
	ASSERT (SELECT count(*) FROM public.qsl_cards WHERE qso_id IN (owned,legacy)
		AND method = 'paper' AND received_status = 'confirmed') = 2;
	ASSERT NOT has_column_privilege('public.qsos', 'verification_code', 'SELECT');
	RESET ROLE;
END;
$$;
ROLLBACK;
