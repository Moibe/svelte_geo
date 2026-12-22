CREATE TABLE `flags_historial` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`clave` text NOT NULL,
	`valor` text NOT NULL,
	`desde` text DEFAULT (datetime('now')) NOT NULL,
	`origen` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ventas` (
	`sesion` text PRIMARY KEY NOT NULL,
	`creada` integer NOT NULL,
	`importe` integer,
	`moneda` text,
	`pais` text,
	`persona` text,
	`fila` text NOT NULL,
	`completa` integer DEFAULT false NOT NULL,
	`version` integer NOT NULL,
	`anotada_en` text DEFAULT (datetime('now')) NOT NULL
);
