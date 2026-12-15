-- Creates the three application roles. Run ONCE by hand against the DdotsMail database (never the host's own):
--   docker exec -i ddotmail-postgres psql -U ddotmail_bootstrap -d ddotmail \
--     -v owner_pw="'...'" -v app_pw="'...'" -v admin_pw="'...'" < deploy/postgres/init-roles.sql
-- Idempotent. Touches only roles named ddotmail_*, and only inside this container's cluster.
\set ON_ERROR_STOP on

select format('create role ddotmail_owner login createdb nobypassrls password %L', :owner_pw)
 where not exists (select 1 from pg_roles where rolname = 'ddotmail_owner') \gexec
select format('create role ddotmail_app login nobypassrls nosuperuser password %L', :app_pw)
 where not exists (select 1 from pg_roles where rolname = 'ddotmail_app') \gexec
select format('create role ddotmail_admin login bypassrls nosuperuser password %L', :admin_pw)
 where not exists (select 1 from pg_roles where rolname = 'ddotmail_admin') \gexec

select format('alter role ddotmail_owner password %L', :owner_pw) \gexec
select format('alter role ddotmail_app password %L', :app_pw) \gexec
select format('alter role ddotmail_admin password %L', :admin_pw) \gexec

alter database ddotmail owner to ddotmail_owner;
revoke all on database ddotmail from public;
grant connect on database ddotmail to ddotmail_app, ddotmail_admin;
