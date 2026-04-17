-- Fix compatibility for legacy trigger code that still references NEW.whatsapp_number.
-- This migration keeps user provisioning stable whether code writes `phone` or `whatsapp_number`.

-- 1) Keep a compatibility column on user_profiles so old/new code paths can coexist.
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS notes TEXT;

UPDATE public.user_profiles
SET whatsapp_number = phone
WHERE whatsapp_number IS NULL
  AND phone IS NOT NULL;

UPDATE public.user_profiles
SET phone = whatsapp_number
WHERE phone IS NULL
  AND whatsapp_number IS NOT NULL;

CREATE OR REPLACE FUNCTION public.sync_user_profiles_phone_whatsapp()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.phone IS NULL AND NEW.whatsapp_number IS NOT NULL THEN
    NEW.phone := NEW.whatsapp_number;
  ELSIF NEW.whatsapp_number IS NULL AND NEW.phone IS NOT NULL THEN
    NEW.whatsapp_number := NEW.phone;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sync_user_profiles_phone_whatsapp ON public.user_profiles;
CREATE TRIGGER trigger_sync_user_profiles_phone_whatsapp
  BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_user_profiles_phone_whatsapp();

-- 2) Replace handle_new_auth_user with a safe version that reads phone values
-- from auth.users raw metadata (never from NEW.whatsapp_number).
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_email text;
  v_role role_enum;
  v_phone text;
BEGIN
  v_email := NEW.email;
  v_full_name := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'name',
    split_part(COALESCE(NEW.email, ''), '@', 1)
  );
  v_phone := COALESCE(
    NEW.raw_user_meta_data->>'phone',
    NEW.raw_user_meta_data->>'whatsapp_number'
  );

  IF v_email IS NOT NULL AND LOWER(v_email) IN ('admin@gmail.com', 'hidayat.suli@gmail.com') THEN
    v_role := 'admin';
  ELSE
    v_role := 'account_manager';
  END IF;

  -- Never block auth user creation if profile bootstrap fails.
  BEGIN
    INSERT INTO public.user_profiles (
      user_id,
      email,
      full_name,
      phone,
      whatsapp_number,
      role,
      is_active
    )
    VALUES (
      NEW.id,
      v_email,
      COALESCE(v_full_name, split_part(COALESCE(NEW.email, ''), '@', 1), NEW.id::text),
      v_phone,
      v_phone,
      v_role,
      true
    )
    ON CONFLICT (user_id) DO NOTHING;
  EXCEPTION
    WHEN OTHERS THEN
      RAISE WARNING 'handle_new_auth_user skipped profile bootstrap for user %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_auth_user();

-- 3) NOTE:
-- Avoid broad auto-rewrites of trigger function definitions here.
-- String replacement can invalidate PL/pgSQL assignment targets.
-- We explicitly replace the known provisioning trigger above.
