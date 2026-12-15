# Sauvegarde, restauration et reprise après incident

## Sauvegarde

`scripts/backup.sh` produit une sauvegarde complète (`pg_dump` format custom,
compressée) accompagnée de son empreinte SHA-256, vérifie immédiatement que
l'archive est lisible, puis supprime les sauvegardes plus anciennes que
`BACKUP_RETENTION_DAYS` (30 jours par défaut).

```bash
DATABASE_OWNER_URL=postgres://erp_owner:…@localhost/school_erp BACKUP_DIR=/srv/backups scripts/backup.sh
```

- Docker : le service `backup` (profil `backup`) l'exécute chaque jour.
- Copie hors site **obligatoire** (incendie, vol, panne disque) : définir
  `BACKUP_UPLOAD_CMD`, par exemple
  `aws s3 cp --sse AES256 {} s3://bucket-prive/school-erp/` (bucket privé,
  versionné, avec règle de rétention). Les fichiers sont créés en mode `600`.
- Sauvegarder **séparément** `.env.docker` (au minimum `DATA_ENCRYPTION_KEY`)
  dans un coffre-fort : sans cette clé, les secrets MFA restaurés sont
  inutilisables (les utilisateurs devront reconfigurer leur MFA).

## Test de restauration (périodique)

`scripts/restore-verify.sh` restaure une sauvegarde dans une base temporaire et
vérifie : l'empreinte SHA-256, la restauration sans erreur, le nombre de lignes
de chaque table (comparé à la source si `SOURCE_URL` est fourni), l'activation
de la RLS sur toutes les tables d'école, et qu'`erp_app` sans contexte ne voit
aucun établissement. La base temporaire est ensuite supprimée.

```bash
ADMIN_URL=postgres://postgres:…@localhost/postgres \
SOURCE_URL=postgres://erp_owner:…@localhost/school_erp \
APP_URL_TEMPLATE='postgres://erp_app:…@localhost/%s' \
scripts/restore-verify.sh /srv/backups/school_erp-20261214T180858Z.dump
```

À planifier **chaque semaine** (cron) et à consigner. Avec Docker Compose,
le service `restore-check` (profil `backup`) le fait automatiquement sur la
dernière sauvegarde (première exécution une heure après le démarrage, puis tous
les 7 jours) ; le résultat est dans `docker compose logs restore-check`. Sur un système en
production, un écart de comptage par rapport à la source est normal si des
écritures ont eu lieu après la sauvegarde ; lancer alors le test sans
`SOURCE_URL` ou sur la sauvegarde d'une base figée.

Exécution réelle lors de la livraison de la Phase 1 :

```
backup ok: …/school_erp-20261214T180858Z.dump (84K)
school_erp-20261214T180858Z.dump: OK
restored into restore_check_20261214180859
row counts identical to source
RLS enabled on all tenant tables
erp_app without context sees 0 tenants
schema version: 0002_permissions_catalog.sql
RESTORE TEST PASSED
```

Exécution réelle lors de la livraison de la Phase 8 (base de démonstration
complète, schéma 0010, 712 Ko) :

```
backup ok: …/school_erp-20261215T044623Z.dump (712K)
school_erp-20261215T044623Z.dump: OK
restored into restore_check_20261215044654
restored counts: academic_years=4 accounting_settings=2 announcements=4 audit_log=764 …
row counts identical to source
RLS enabled on all tenant tables
erp_app without context sees 0 tenants
schema version: 0010_offline_security.sql
RESTORE TEST PASSED
```

## Plan de reprise après incident (PRA)

Objectifs : **RPO 24 h** (perte maximale avec une sauvegarde quotidienne ; à
réduire par l'archivage WAL continu si nécessaire), **RTO 4 h**.

1. **Constater et isoler** : arrêter l'exposition publique
   (`docker compose stop caddy web`), noter l'heure et la nature de l'incident.
2. **Préserver** : copier le volume de données et les journaux avant toute
   intervention (utile en cas d'attaque).
3. **Préparer un serveur** sain (même procédure que `installation.md`),
   restaurer `.env.docker` depuis le coffre-fort.
4. **Restaurer** la dernière sauvegarde valide :
   ```bash
   docker compose --env-file .env.docker up -d db
   docker compose --env-file .env.docker exec -T db dropdb -U postgres --if-exists school_erp
   docker compose --env-file .env.docker exec -T db createdb -U postgres -O erp_owner school_erp
   docker compose --env-file .env.docker exec -T db pg_restore -U postgres -d school_erp --exit-on-error < school_erp-XXXX.dump
   ```
5. **Vérifier** avec `restore-verify.sh`, puis démarrer `migrate`, `api`, `web`, `caddy`.
6. **En cas de compromission** : changer tous les secrets (`SESSION_SECRET`,
   mots de passe des rôles), révoquer toutes les sessions
   (`UPDATE sessions SET revoked_at = now(), revoke_reason = 'incident'`),
   imposer le changement des mots de passe, analyser `audit_log`.
7. **Informer** les établissements concernés et consigner l'incident.

Exercice de reprise complet recommandé deux fois par an.
