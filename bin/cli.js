#!/usr/bin/env node

import * as commander from "commander";

import packageData from "../package.json" with {type: "json"};

let cli = new commander.Command()
	.name(packageData.name)
	.description(packageData.description)

cli.command("version")
	.description(`Output ${packageData.name}'s current version number`)
	.action(() => console.log(packageData.version));

// TODO(volt): add the missing builder config options for this command.
cli.command("build")
	.description(`Build a static blogsite using ${packageData.name}`)
	.option("--override-docs, -d", "Write documents even if they haven't been updated")
	.option("--override-assets, -a", "Write assets even if they haven't been updated")
	.option("--override-static, -s", "Write static files even if they haven't been updated")
	.option("--override, -o <paths...>", "Write these items even if they haven't been updated")
	.option("--root, -r <path>", "Set the directory to use as root.")
	.action(async (options, _command) => {
		const balaur = await import("../src/balaur.js");

		let builderConfig = {
			rootPath: options.root,
		};

		let buildOpts = {
			overrideDocs: options.overrideDocs,
			overrideAssets: options.overrideAssets,
			overrideStatic: options.overrideStatic,
			overrideItems: options.override,
		};

		let builder = new balaur.Builder(builderConfig);
		await builder.buildSite(buildOpts);
	});

cli.parse();
