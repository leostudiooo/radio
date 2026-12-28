-- Keep the existing per-command ownership policies. Restrictive policies
-- intersect with them without changing public reads or definer RPCs.
DO $$
DECLARE
	target text;
	admin_check constant text := $predicate$
		EXISTS (SELECT 1 FROM public.profiles WHERE id = (SELECT auth.uid()) AND role = 'admin')
	$predicate$;
BEGIN
	FOREACH target IN ARRAY ARRAY['qsos', 'equipment', 'qsl_cards'] LOOP
		EXECUTE format('CREATE POLICY admin_insert ON public.%I AS RESTRICTIVE
			FOR INSERT TO authenticated WITH CHECK (%s)', target, admin_check);
		EXECUTE format('CREATE POLICY admin_update ON public.%I AS RESTRICTIVE
			FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', target, admin_check, admin_check);
		EXECUTE format('CREATE POLICY admin_delete ON public.%I AS RESTRICTIVE
			FOR DELETE TO authenticated USING (%s)', target, admin_check);
	END LOOP;
END;
$$;

-- TRUNCATE is outside row security, including on legacy broad grants.
REVOKE TRUNCATE ON public.profiles, public.qsos, public.equipment, public.qsl_cards
	FROM anon, authenticated;

-- handle_new_user still bootstraps the first admin as the table owner.
-- prevent_role_escalation already guards subsequent changes of role.
ALTER POLICY "Users can insert own profile" ON public.profiles
	WITH CHECK (id = (SELECT auth.uid()) AND role = 'user');

-- A NOT VALID check would still reject unrelated edits and confirmations
-- on historical rows. Check only new intervals and actual time changes.
CREATE FUNCTION private.check_qso_interval()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
	IF NEW.time_off < NEW.time_on AND (TG_OP = 'INSERT'
		OR NEW.time_on IS DISTINCT FROM OLD.time_on
		OR NEW.time_off IS DISTINCT FROM OLD.time_off)
	THEN
		RAISE EXCEPTION 'QSO time_off precedes time_on'
			USING ERRCODE = '23514', CONSTRAINT = 'qsos_time_order';
	END IF;
	RETURN NEW;
END;
$$;

CREATE TRIGGER check_qso_interval
	BEFORE INSERT OR UPDATE OF time_on, time_off ON public.qsos
	FOR EACH ROW EXECUTE FUNCTION private.check_qso_interval();

-- OLD fields are null on INSERT. Only apply actual changes to each card:
-- unchanged historical N and projected Y cannot distinguish invalid/pending
-- and confirmed/received respectively.
CREATE OR REPLACE FUNCTION private.sync_qso_qsl_cards()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
	IF pg_trigger_depth() > 1 THEN
		RETURN NEW;
	END IF;

	IF NEW.qsl_sent IS DISTINCT FROM OLD.qsl_sent
		OR NEW.qsl_rcvd IS DISTINCT FROM OLD.qsl_rcvd
		OR NEW.qsl_sent_via IS DISTINCT FROM OLD.qsl_sent_via
		OR NEW.qsl_rcvd_via IS DISTINCT FROM OLD.qsl_rcvd_via
		OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
	THEN
		INSERT INTO public.qsl_cards (
			qso_id,
			method,
			sent_status,
			received_status,
			sent_via,
			received_via,
			received_date
		)
		VALUES (
			NEW.id,
			'paper',
			CASE
				WHEN NEW.qsl_sent IS NULL THEN NULL
				WHEN upper(NEW.qsl_sent) = 'Y' THEN 'sent'
				WHEN upper(NEW.qsl_sent) = 'I' THEN 'invalid'
				ELSE 'pending'
			END,
			CASE
				WHEN NEW.verified_at IS NOT NULL THEN 'confirmed'
				WHEN upper(NEW.qsl_rcvd) = 'Y' THEN 'received'
				WHEN upper(NEW.qsl_rcvd) = 'I' THEN 'invalid'
				WHEN NEW.qsl_rcvd IS NULL THEN NULL
				ELSE 'pending'
			END,
			NEW.qsl_sent_via,
			NEW.qsl_rcvd_via,
			NEW.verified_at::date
		)
		ON CONFLICT (qso_id, method) DO UPDATE
		SET
			sent_status = CASE WHEN NEW.qsl_sent IS DISTINCT FROM OLD.qsl_sent
				THEN excluded.sent_status ELSE public.qsl_cards.sent_status END,
			received_status = CASE WHEN NEW.qsl_rcvd IS DISTINCT FROM OLD.qsl_rcvd OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
				THEN excluded.received_status ELSE public.qsl_cards.received_status END,
			sent_via = CASE WHEN NEW.qsl_sent_via IS DISTINCT FROM OLD.qsl_sent_via
				THEN excluded.sent_via ELSE public.qsl_cards.sent_via END,
			received_via = CASE WHEN NEW.qsl_rcvd_via IS DISTINCT FROM OLD.qsl_rcvd_via
				THEN excluded.received_via ELSE public.qsl_cards.received_via END,
			received_date = coalesce(public.qsl_cards.received_date, excluded.received_date);
	END IF;

	IF NEW.lotw_qsl_sent IS DISTINCT FROM OLD.lotw_qsl_sent
		OR NEW.lotw_qsl_rcvd IS DISTINCT FROM OLD.lotw_qsl_rcvd
	THEN
		INSERT INTO public.qsl_cards (qso_id, method, sent_status, received_status)
		VALUES (
			NEW.id,
			'lotw',
			CASE
				WHEN NEW.lotw_qsl_sent IS NULL THEN NULL
				WHEN upper(NEW.lotw_qsl_sent) = 'Y' THEN 'sent'
				WHEN upper(NEW.lotw_qsl_sent) = 'I' THEN 'invalid'
				ELSE 'pending'
			END,
			CASE
				WHEN NEW.lotw_qsl_rcvd IS NULL THEN NULL
				WHEN upper(NEW.lotw_qsl_rcvd) = 'Y' THEN 'received'
				WHEN upper(NEW.lotw_qsl_rcvd) = 'I' THEN 'invalid'
				ELSE 'pending'
			END
		)
		ON CONFLICT (qso_id, method) DO UPDATE
		SET
			sent_status = CASE WHEN NEW.lotw_qsl_sent IS DISTINCT FROM OLD.lotw_qsl_sent
				THEN excluded.sent_status ELSE public.qsl_cards.sent_status END,
			received_status = CASE WHEN NEW.lotw_qsl_rcvd IS DISTINCT FROM OLD.lotw_qsl_rcvd
				THEN excluded.received_status ELSE public.qsl_cards.received_status END;
	END IF;

	IF NEW.eqsl_qsl_sent IS DISTINCT FROM OLD.eqsl_qsl_sent
		OR NEW.eqsl_qsl_rcvd IS DISTINCT FROM OLD.eqsl_qsl_rcvd
	THEN
		INSERT INTO public.qsl_cards (qso_id, method, sent_status, received_status)
		VALUES (
			NEW.id,
			'eqsl',
			CASE
				WHEN NEW.eqsl_qsl_sent IS NULL THEN NULL
				WHEN upper(NEW.eqsl_qsl_sent) = 'Y' THEN 'sent'
				WHEN upper(NEW.eqsl_qsl_sent) = 'I' THEN 'invalid'
				ELSE 'pending'
			END,
			CASE
				WHEN NEW.eqsl_qsl_rcvd IS NULL THEN NULL
				WHEN upper(NEW.eqsl_qsl_rcvd) = 'Y' THEN 'received'
				WHEN upper(NEW.eqsl_qsl_rcvd) = 'I' THEN 'invalid'
				ELSE 'pending'
			END
		)
		ON CONFLICT (qso_id, method) DO UPDATE
		SET
			sent_status = CASE WHEN NEW.eqsl_qsl_sent IS DISTINCT FROM OLD.eqsl_qsl_sent
				THEN excluded.sent_status ELSE public.qsl_cards.sent_status END,
			received_status = CASE WHEN NEW.eqsl_qsl_rcvd IS DISTINCT FROM OLD.eqsl_qsl_rcvd
				THEN excluded.received_status ELSE public.qsl_cards.received_status END;
	END IF;

	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.sync_qsl_card_to_qso()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
	sent_adif text := CASE NEW.sent_status
		WHEN 'sent' THEN 'Y'
		WHEN 'invalid' THEN 'I'
		WHEN 'pending' THEN 'Q'
		ELSE NULL
	END;
	received_adif text := CASE NEW.received_status
		WHEN 'received' THEN 'Y'
		WHEN 'confirmed' THEN 'Y'
		WHEN 'invalid' THEN 'I'
		WHEN 'pending' THEN 'N'
		ELSE NULL
	END;
BEGIN
	-- Nested projections also run under the public confirmation RPC. Direct
	-- card writes must pass both the table policies and this ownership check.
	IF auth.uid() IS NOT NULL AND NOT EXISTS (
		SELECT 1
		FROM public.qsos
		WHERE id = NEW.qso_id AND (
			profile_id = auth.uid()
			OR (pg_trigger_depth() > 1 AND NEW.method = 'paper'
				AND NEW.received_status = 'confirmed' AND verified_at IS NOT NULL)
		)
	) THEN
		RAISE EXCEPTION 'QSL card does not belong to the authenticated user';
	END IF;

	CASE NEW.method
		WHEN 'paper' THEN
			UPDATE public.qsos
			SET
				qsl_sent = sent_adif,
				qsl_sent_via = NEW.sent_via,
				qsl_rcvd = received_adif,
				qsl_rcvd_via = NEW.received_via,
				verified_at = CASE
					WHEN NEW.received_status = 'confirmed' THEN coalesce(verified_at, now())
					WHEN TG_OP = 'UPDATE' AND OLD.received_status = 'confirmed' THEN NULL
					ELSE verified_at
				END
			WHERE id = NEW.qso_id;
		WHEN 'lotw' THEN
			UPDATE public.qsos
			SET
				lotw_qsl_sent = sent_adif,
				lotw_qsl_rcvd = received_adif
			WHERE id = NEW.qso_id;
		WHEN 'eqsl' THEN
			UPDATE public.qsos
			SET
				eqsl_qsl_sent = sent_adif,
				eqsl_qsl_rcvd = received_adif
			WHERE id = NEW.qso_id;
	END CASE;

	RETURN NEW;
END;
$$;

-- Repair only known invalid projections, never infer card status from N.
UPDATE public.qsl_cards SET sent_status = sent_status
WHERE sent_status = 'invalid' OR received_status = 'invalid';
