-- 974: начисление гостю без события — новая карточка без телефона и почты (ВГ 24.12.2026).
-- Правило 28.09 «нужен контакт» устарело: с 842 новый человек заводится черновой карточкой
-- (is_draft), полной она станет сама с паспортом и гражданством. От дублей — окно сверяет
-- вписанное имя со справочником до сохранения.
do $mig$
declare
    s text := pg_get_functiondef('public.fin_guest_prepare_visit(jsonb)'::regprocedure);
    a text := $x$        -- без контакта карточка неотличима от тёзки — каталог превращается в свалку (ВГ, 28.09)
        if v_phone is null and v_email is null then
            raise exception 'contact_required' using detail = 'Для новой карточки нужен телефон или почта';
        end if;
$x$;
    b text := $x$phone, email, user_type, notes)$x$;
    c text := $x$'Заведён при оплате: гость без события')$x$;
begin
    if position(a in s) = 0 or position(b in s) = 0 or position(c in s) = 0 then
        raise exception 'fin_guest_prepare_visit: место правки не найдено — функция менялась, правьте миграцию';
    end if;
    s := replace(s, a, '');
    s := replace(s, b, 'phone, email, user_type, is_draft, notes)');
    s := replace(s, c, $x$true, 'Заведён при оплате: гость без события')$x$);
    execute s;
end
$mig$;
