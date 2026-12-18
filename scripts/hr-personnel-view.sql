CREATE SQL SECURITY DEFINER VIEW IF NOT EXISTS `sansai_school`.`eform_personnel_names` AS
SELECT TRIM(CONCAT(TRIM(COALESCE(`prefix`, '')), TRIM(`first_name`), ' ', TRIM(`last_name`))) AS `full_name`,
       TRIM(`first_name`) AS `first_name`,
       TRIM(`last_name`) AS `last_name`
FROM `sansai_school`.`users`
WHERE `status` = 'approved'
  AND COALESCE(`role`, '') NOT IN ('pa', 'student')
  AND TRIM(`first_name`) <> ''
  AND TRIM(`last_name`) <> '';

SELECT COUNT(*) AS `eligible_personnel_count` FROM `sansai_school`.`eform_personnel_names`;
