-- Kolejne wartości domyślne ofert: faktura i VAT, cennik hurtowy (B2B), usługi dodatkowe, liczba sztuk.
alter table public.seller_defaults drop constraint seller_defaults_key_check,
  add constraint seller_defaults_key_check check (key in ('shipping_rates', 'handling_time', 'return_policy', 'implied_warranty', 'warranty',
    'responsible_person', 'responsible_producer', 'location', 'invoice', 'tax_subject', 'tax_rate_cz', 'wholesale_price_list',
    'additional_services', 'stock'));
