import * as fs from "node:fs";
import * as path from "node:path";
import * as process from "node:process";
import * as util from "node:util";

import * as utils from "./utils.js";
import * as inform from "./inform.js";

import * as asciidoctor from "@asciidoctor/core";
import * as estk from "es-toolkit";
import * as lightningcss from "lightningcss";
import * as luxon from "luxon";
import * as swc from "@swc/core";
import nunjucks from "nunjucks";
import slugify from "slugify";

// TODO: make balaur more testable and test it.

// TODO: skip writing to the registry file if it hasn't changed (or don't stage to docMap files that
// will be skipped).

// TODO: name output files according to ID.

// TODO: consider minifying SVG (svgo, probably).

// TODO: warn when a certain label key is missing from a locale.

// TODO: test for the validity of locale and config JSON files (e.g. whether they have the "labels"
// property).

export const EXT_CSS = ".css";
export const EXT_DOC = ".adoc";
export const EXT_DRAFT = ".draft";
export const EXT_HTML = ".html";
export const EXT_JS = ".js";
export const EXT_JSON = ".json";
export const EXT_TEMPLATE = ".njk";

export const ITEM_TYPE_DOC = "document";
export const ITEM_TYPE_PAGE = "page";
export const ITEM_TYPE_ASSET = "asset";
export const ITEM_TYPE_STATIC = "static file";

// Registry is an object (stored as JSON) mapping document paths to:
// * title: string.
// * publishDate: ISO 8601 timestamp.
// * lastUpdateDate: ISO 8601 timestamp.
// * subjectIds: array of subject ID.
// * authorIds: array of author ID.
// * localeId: locale ID.
// * localeMap: object map of locale ID to document path.

export const KEY_ROOT_DATA = Symbol("rootData");

// To split lists separated by commas.
export const PAT_COMMA_DIVIDER = /\s*,\s*/;
// Captures [key.to.item] or [transform:key.to.item] in labels.
export const PAT_LABEL_FMT = /\[(?:(?<transform>\w+):)?(?<key>[\w.]+)\]/g;

export const FMT_FILTER_TRANSFORMS = {
	upper: (text, localeId) => text.toLocaleUpperCase(localeId),
	lower: (text, localeId) => text.toLocaleLowerCase(localeId),
	capital: (text, localeId) => {
		let firstChar = text.charAt(0).toLocaleUpperCase(localeId);
		let restChars = text.substring(1).toLocaleLowerCase(localeId);

		return firstChar + restChars;
	}
};

export function renderLabelFmt(fmt, obj, ctx) {
	return fmt.replaceAll(PAT_LABEL_FMT, (...args) => {
		let {key, transform} = args.at(-1);

		let targetObj = obj;

		for (let keyPart of key.split(".")) {
			targetObj = targetObj[keyPart];

			if (!targetObj) {
				// TODO: inform the user of this with a warning using context.
				return key;
			}
		}

		if (!transform) {
			return targetObj.toString();
		}

		let transformFunc = FMT_FILTER_TRANSFORMS[transform];

		if (!transformFunc) {
			// TODO: inform the user of this with a warning using context.
			return `${transform}:${targetObj.toString()}`;
		}

		return transformFunc(targetObj, ctx.localeId);
	});
}

export function njkFilterFmt(fmt, obj) {
	return renderLabelFmt(fmt, obj, this.getVariables());
}

export const DEFAULT_ROOT_PATH = ".";
export const DEFAULT_NAME_DIVIDER = "_";
export const DEFAULT_DOC_ID_SEP = "-";
export const DEFAULT_ATTR_KEY_TEMPLATE = "template";
export const DEFAULT_ATTR_KEY_SUBJECTS = "subjects";
export const DEFAULT_ATTR_KEY_AUTHORS = "authors";

export const DEFAULT_SLUGIFY_OPTS = {
	replacement: "_",
	strict: true,
};

export const DEFAULT_JS_MINIFY_OPTS = {
	module: true,
	compress: {
		arguments: true,
		arrows: true,
		booleans: true,
		booleans_as_integers: true,
		collapse_vars: true,
		comparisons: true,
		computed_props: true,
		conditionals: true,
		dead_code: true,
		defaults: true,
		directives: true,
		drop_console: false,
		drop_debugger: false,
		ecma: 2023,
		evaluate: true,
		hoist_funs: true,
		hoist_props: true,
		hoist_vars: true,
		if_return: true,
		inline: true,
		join_vars: true,
		keep_classnames: false,
		keep_fargs: false,
		keep_infinity: false,
		loops: true,
		negate_iife: true,
		passes: 0,
		properties: true,
		reduce_funcs: true,
		reduce_vars: true,
		sequences: true,
		side_effects: true,
		switches: true,
		toplevel: true,
		typeofs: true,
		unsafe: true,
		unsafe_arrows: true,
		unsafe_comps: true,
		unsafe_Function: true,
		unsafe_math: true,
		unsafe_symbols: true,
		unsafe_methods: true,
		unsafe_proto: true,
		unsafe_regexp: true,
		unsafe_undefined: true,
		unused: true,
	},
	mangle: {
		props: {},
		topLevel: true,
		keepClassNames: false,
		keepFnNames: false,
	},
	format: {
		comments: false,
	},
};

export const DEFAULT_CSS_MINIFY_OPTS = {
	// NOTE(volt): empty for now as there are no relevant options to set.
};

export class Builder {
	constructor(userConfig) {
		this.config = {
			rootPath: DEFAULT_ROOT_PATH,
			nameDivider: DEFAULT_NAME_DIVIDER,
			docIdSep: DEFAULT_DOC_ID_SEP,
			attrKeyTemplate: DEFAULT_ATTR_KEY_TEMPLATE,
			attrKeySubjects: DEFAULT_ATTR_KEY_SUBJECTS,
			attrKeyAuthors: DEFAULT_ATTR_KEY_AUTHORS,
			slugifyOpts: DEFAULT_SLUGIFY_OPTS,
			jsMinifyOpts: DEFAULT_JS_MINIFY_OPTS,
			cssMinifyOpts: DEFAULT_CSS_MINIFY_OPTS,
		};

		estk.merge(this.config, userConfig ?? {});

		this.config.docPath ??= utils.pathMake(this.config.rootPath, "documents");
		this.config.siteConfigPath ??= utils.pathMake(this.config.rootPath, "config.json");
		this.config.templatesPath ??= utils.pathMake(this.config.rootPath, "templates");
		this.config.pagesPath ??= utils.pathMake(this.config.rootPath, "pages");
		this.config.staticPath ??= utils.pathMake(this.config.rootPath, "static");
		this.config.assetsPath ??= utils.pathMake(this.config.rootPath, "assets");
		this.config.outPath ??= utils.pathMake(this.config.rootPath, "site");
		this.config.localesPath ??= utils.pathMake(this.config.rootPath, "locales");
		this.config.authorsPath ??= utils.pathMake(this.config.rootPath, "authors.json");
		this.config.registryPath ??= utils.pathMake(this.config.rootPath, "registry.json");

		// Site-wide configuration (obtained from the site config file).
		this.siteConfig = {};

		// Documents that belong together (translations) are accumulated here.
		// Used to verify compatibility between them and serve translation links to all
		// individual items when building.
		//
		// Type description:
		// obj of [document ID] to (obj of [locale ID] to [document content info])
		//
		// Where <document content info> is:
		// * docPath (string): document .adoc file path.
		// * templatePath (string): template .njk file path.
		// * outPath (string): output .html file path.
		// * isDraft (boolean): is it a .draft file?
		// * modTime (luxon.DateTime): document's last modified time.
		// * docData (asciidoc.Document): Asciidoc document.
		// * subjectIds (string[]): list of subject ID.
		// * authorIds (string[]): list of author ID.
		//
		// Additionally, within each document ID object, there's an entry with a unique
		// Symbol (KEY_ROOT_DATA at the time of writing this) that maps to two Sets
		// `subjectIds` and `authorIds` in order to track the subjects and authors used
		// across translations of a document and identify discrepancies.
		this.docMap = {};

		// Map of locale IDs to locale configs (obtained from locale JSON files).
		this.locales = {};

		// Map of output paths (string) to an object with keys:
		// * type (string): type name of the item, one of "document", "page", "static file",
		//   or "asset".
		// * path (string): path to the item's source.
		//
		// Used to find conflicts.
		this.builtFiles = {};

		this.nunjucksLoader = new nunjucks.FileSystemLoader(
			[this.config.templatesPath],
			{noCache: true},
		);

		this.nunjucksEnv = new nunjucks.Environment(this.nunjucksLoader, {
			thrownOnUndefined: true,
			trimBlocks: true,
			lstripBlocks: true,
		});

		this.nunjucksEnv.addFilter("fmt", njkFilterFmt);
	}

	parseSiteConfig(buildOpts) {
		this.siteConfig = utils.fileRead(this.config.siteConfigPath);

		if (!this.siteConfig) {
			inform.warn(`failed to read site config <path|${this.config.siteConfigPath}>.`);
		}
	}

	parseLocales(buildOpts) {
		let entries = fs.readdirSync(this.config.localesPath, {withFileTypes: true});

		for (let entry of entries) {
			if (!entry.isFile() || !entry.name.endsWith(EXT_JSON)) {
				continue;
			}

			let entryPath = path.join(entry.parentPath, entry.name);

			let entryContent = utils.fileRead(entryPath);

			if (!entryContent) {
				inform.warn(`failed to read locale config at <path|${entryPath}>.`);
				continue;
			}

			let localeId = path.basename(entryPath, EXT_JSON);
			let entryConfig = JSON.parse(entryContent);

			this.locales[localeId] = entryConfig;
		}
	}

	// NOTE(volt): in theory, this function is not called with invalid locale IDs.
	localizeDate(date, format) {
		let localeId = date.locale;
		let locale = this.locales[localeId];

		let dateKeys = {
			weekDayName: date.toFormat("cccc"),
			monthDay: date.toFormat("d"),
			monthName: date.toFormat("LLLL"),
			year: date.toFormat("y"),
			time24: date.toFormat("T"),
		};

		return format.replaceAll(PAT_LABEL_FMT, (...args) => {
			let {key, transform} = args.at(-1);

			let dateKey = dateKeys[key];

			if (!transform) {
				// TODO: inform the user of this with a warning using context.
				return dateKey ?? key;
			}

			let transformFunc = FMT_FILTER_TRANSFORMS[transform];

			if (!transformFunc) {
				// TODO: inform the user of this with a warning using context.
				return `${transform}:${dateKey}`;
			}

			return transformFunc(dateKey, localeId);
		});
	}

	// Mark a document for building, and parse its Asciidoc content.
	async #stageDoc(docPath) {
		let pathShort = utils.pathMake(docPath);

		let stat = fs.statSync(pathShort, {throwIfNoEntry: false});

		if (!stat || !stat.isFile()) {
			inform.warn(`file <path|${pathShort}> not found. Staging skipped.`);
			return;
		}

		let name = path.basename(pathShort, EXT_DOC);

		let isDraft = false;

		if (name.endsWith(EXT_DRAFT)) {
			isDraft = true;

			// Remove draft extension.
			name = name.slice(0, -EXT_DRAFT.length);
		}

		let nameParts = name.split(this.config.nameDivider);

		if (nameParts.length < 3) {
			inform.warn(`document <path|${pathShort}> has no locale suffix. Staging skipped.`);
			return;
		}

		// List of parts without the locale parts.
		let idParts = nameParts.slice(0, -2);

		// There must be at least one non-empty part before the locale parts.
		if (!idParts.find(part => part !== "")) {
			inform.warn(`document <path|${pathShort}> has an invalid name (zero non-empty parts before the locale suffix). Staging skipped.`);
			return;
		}

		let localeParts = nameParts.slice(-2);
		let localeId = `${localeParts[0].toLowerCase()}-${localeParts[1].toUpperCase()}`;

		let locale = this.locales[localeId];

		if (!locale) {
			inform.warn(`document <path|${pathShort}> has an invalid locale id <id|${localeId}>. Staging skipped.`);
			return;
		}

		let docData = await asciidoctor.loadFile(pathShort);

		let templatePathAttr = docData.attributes[this.config.attrKeyTemplate];

		if (!templatePathAttr) {
			inform.warn(`document <path|${pathShort}> has no template path attribute <id|${this.config.attrKeyTemplate}>. Staging skipped.`);
			return;
		}

		let templatePath = utils.pathMake(this.config.templatesPath, templatePathAttr + EXT_TEMPLATE);

		let templateStat = fs.statSync(templatePath, {throwIfNoEntry: false});

		if (!templateStat || !templateStat.isFile()) {
			inform.warn(`could not find template <path|${templatePath}> for document <path|${pathShort}>. Staging skipped.`);
			return;
		}

		let id = idParts.join(this.config.docIdSep);

		let docPathRel = path.relative(this.config.docPath, path.dirname(pathShort));

		let slugOpts = estk.merge(this.config.slugifyOpts, {locale: localeId});

		let outPath = utils.pathMake(
			slugify(this.config.outPath, slugOpts),
			localeId,
			slugify(docPathRel, slugOpts),
			slugify(id, slugOpts) + EXT_HTML,
		);

		let modTime = luxon.DateTime.fromJSDate(stat.mtime).setLocale(localeId);

		let subjectIds = docData.attributes[this.config.attrKeySubjects]?.split(PAT_COMMA_DIVIDER) ?? [];
		let authorIds = docData.attributes[this.config.attrKeyAuthors]?.split(PAT_COMMA_DIVIDER) ?? [];

		if (!this.docMap[id]) {
			this.docMap[id] = {};
			this.docMap[id][KEY_ROOT_DATA] = {
				subjectIds: new Set(),
				authorIds: new Set(),
			};
		}

		let rootData = this.docMap[id][KEY_ROOT_DATA];

		subjectIds.forEach(id => rootData.subjectIds.add(id));
		authorIds.forEach(id => rootData.authorIds.add(id));

		this.docMap[id][localeId] = {
			docPath: pathShort,
			templatePath: templatePath,
			outPath: outPath,
			isDraft: isDraft,
			modTime: modTime,
			docData: docData,
			subjectIds: subjectIds,
			authorIds: authorIds,
		};
	}

	async stageDocs(buildOpts) {
		let docPathStat = fs.statSync(this.config.docPath, {throwIfNoEntry: false});

		if (!docPathStat || !docPathStat.isDirectory()) {
			inform.warn(`document directory <path|${this.config.docPath}> not found. No documents will be built.`);
			return false;
		}

		let entries = fs.readdirSync(this.config.docPath, {withFileTypes: true, recursive: true});

		for (let entry of entries) {
			if (!entry.isFile() || !entry.name.endsWith(EXT_DOC)) {
				continue;
			}

			let entryPath = path.join(entry.parentPath, entry.name);
			let entryPathRelative = path.relative(this.config.docPath, entryPath);

			await this.#stageDoc(entryPath);
		}

		return true;
	}

	hasBuildConflict(srcType, srcPath, outPath) {
		let conflictFile = this.builtFiles[outPath];

		if (!conflictFile) {
			this.builtFiles[outPath] = {
				type: srcType,
				path: srcPath,
			};

			return false;
		}

		inform.warn(`output path of ${srcType} <path|${srcPath}> conflicts with output path of ${conflictFile.type} <path|${conflictFile.path}> at <path|${outPath}>. Building skipped.`);

		return true;
	}

	async #buildDoc(docId, docLocaleId, docInfo, docIdData, registry, authorMap, buildOpts) {
		let templateContent = utils.fileRead(docInfo.templatePath);

		if (!templateContent) {
			inform.warn(`failed to read template <path|${docInfo.templatePath}> for document <path|${docInfo.docPath}>. Building skipped.`);
			return;
		}

		let html = await docInfo.docData.convert({standalone: false});

		let locale = this.locales[docLocaleId];

		let attrs = docInfo.docData.attributes;

		let config = estk.merge(this.siteConfig, locale.config);

		let rootData = docIdData[KEY_ROOT_DATA];

		let subjectIds = docInfo.subjectIds;

		for (let subjectId of rootData.subjectIds) {
			if (!subjectIds.includes(subjectId)) {
				inform.warn(`document <path|${docInfo.docPath}> is missing the <id|${subjectId}> subject ID from its document group.`);
			}
		}

		for (let subjectId of subjectIds) {
			if (!locale.subjectNames[subjectId]) {
				inform.warn(`no <id|${docLocaleId}> translation for subject ID <id|${subjectId}> in document <path|${docInfo.docPath}>.`);
			}
		}

		let authorIds = docInfo.authorIds;

		for (let authorId of rootData.authorIds) {
			if (!authorIds.includes(authorId)) {
				inform.warn(`document <path|${docInfo.docPath}> is missing the <id|${authorId}> author ID from its document group.`);
			}
		}

		for (let authorId of authorIds) {
			if (!authorMap[authorId]) {
				inform.warn(`unknown author ID <id|${authorId}> in document <path|${docInfo.docPath}>.`);
			}
		}

		if (!docInfo.isDraft) {
			registry[docInfo.docPath] ??= {
				title: docInfo.docData.title,
				publishDate: docInfo.modTime.toISO(),
				localeId: docLocaleId,
			};

			let registryEntry = registry[docInfo.docPath];

			registryEntry.lastUpdateDate = docInfo.modTime.toISO();
			registryEntry.subjectIds = subjectIds;
			registryEntry.authorIds = authorIds;
			
			registryEntry.localeMap = {};

			for (let [localeId, localeDocInfo] of Object.entries(this.docMap[docId])) {
				registryEntry.localeMap[localeId] = utils.pathFrom(this.config.outPath, localeDocInfo.outPath);
			}
		}

		let registryEntry = registry[docInfo.docPath];

		let publishDate = registryEntry?.publishDate ?? docInfo.modTime.toISO();
		let lastUpdateDate = registryEntry?.lastUpdateDate ?? docInfo.modTime.toISO();
		
		let authors = {};

		for (let authorId of authorIds) {
			authors[authorId] = authorMap[authorId] ?? {
				name: renderLabelFmt(
					locale.labels.general.unknownAuthor,
					{authorId: authorId},
					docLocaleId,
				),
			};
		}

		let subjects = {};

		for (let subjectId of subjectIds) {
			subjects[subjectId] = locale.subjectNames[subjectId] ?? renderLabelFmt(
				locale.labels.general.unknownSubject,
				{subjectId: subjectId},
				docLocaleId,
			);
		}

		let locales = {};

		if (docInfo.isDraft) {
			for (let [localeId, localeEntry] of Object.entries(docIdData)) {
				locales[localeId] = {
					name: this.locales[localeId].name,
					path: utils.pathFrom(this.config.outPath, localeEntry.outPath),
				};
			}
		} else {
			for (let [localeId, localePath] of Object.entries(registryEntry.localeMap)) {
				locales[localeId] = localePath;
			}
		}

		let revision;

		if (attrs.revnumber) {
			revision = {
				number: attrs.revnumber,
				remark: attrs.revremark,
			};
		}

		let publishDateObj = luxon.DateTime.fromISO(publishDate, {locale: docLocaleId});
		let lastUpdateDateObj = luxon.DateTime.fromISO(lastUpdateDate, {locale: docLocaleId});

		let dateFormat = locale.dateFormat;

		let nunjucksCtx = {
			labels: locale.labels,
			localeId: docLocaleId,
			docPath: utils.pathFrom(this.config.outPath, docInfo.outPath),
			docTitle: docInfo.docData.title,
			docSubtitle: attrs.subtitle,
			docContent: nunjucks.runtime.markSafe(html),
			docAttrs: attrs,
			docAuthors: authors,
			docSubjects: subjects,
			docLocales: locales,
			docDescription: attrs.description,
			docRevision: revision,
			docPublishDate: {
				timestamp: publishDate,
				label: this.localizeDate(publishDateObj, dateFormat),
			},
			docLastUpdateDate: {
				timestamp: lastUpdateDate,
				label: this.localizeDate(lastUpdateDateObj, dateFormat),
			},
			config: config,
		};

		let docHtml = this.nunjucksEnv.renderString(templateContent, nunjucksCtx);

		if (this.hasBuildConflict(ITEM_TYPE_DOC, docInfo.docPath, docInfo.outPath)) {
			return;
		}

		let docStat = fs.statSync(docInfo.docPath);
		let templateStat = fs.statSync(docInfo.templatePath);
		let outStat = fs.statSync(docInfo.outPath, {throwIfNoEntry: false});

		let docModTime = docStat.mtimeMs;
		let templateModTime = templateStat.mtimeMs;
		let outModTime = outStat?.mtimeMs ?? 0.0;

		let forceBuild = buildOpts.overrideDocs || buildOpts.overrideItems.includes(docInfo.docPath);

		// Silently skip files that haven't been changed and whose template hasn't either.
		if (!forceBuild && (docModTime <= outModTime) && (templateModTime <= outModTime)) {
			return;
		}

		fs.mkdirSync(path.dirname(docInfo.outPath), {recursive: true});
		fs.writeFileSync(docInfo.outPath, docHtml);

		inform.info(`built document <path|${docInfo.docPath}> to <path|${docInfo.outPath}>.`);
	}

	async buildStagedDocs(buildOpts) {
		let registryContent = utils.fileRead(this.config.registryPath);
		let registry = registryContent ? JSON.parse(registryContent) : {};

		let authorsContent = utils.fileRead(this.config.authorsPath);
		let authorMap = authorsContent ? JSON.parse(authorsContent) : {};

		if (!authorsContent) {
			inform.warn(`<path|${this.config.authorsPath}> not found.`);
		}

		if (Object.keys(this.docMap).length === 0) {
			inform.warn(`no documents staged. Building skipped.`);
			return;
		}

		for (let [docId, docIdData] of Object.entries(this.docMap)) {
			for (let [docLocaleId, docInfo] of Object.entries(docIdData)) {
				await this.#buildDoc(
					docId,
					docLocaleId,
					docInfo,
					docIdData,
					registry,
					authorMap,
					buildOpts,
				);
			}
		}

		let registryPretty = JSON.stringify(registry, null, "\t");

		fs.writeFileSync(this.config.registryPath, registryPretty);

		inform.info(`registry file written to <path|${this.config.registryPath}>.`);
	}

	#buildPage(pagePath, localeId, pageContent, force) {
		let nunjucksCtx = {
			localeId: localeId,
		};

		let pageHtml = this.nunjucksEnv.renderString(pageContent, nunjucksCtx);

		let pageId = path.basename(pagePath, EXT_TEMPLATE);

		let pagePathRel = path.relative(this.config.pagesPath, path.dirname(pagePath));

		let slugOpts = estk.merge(this.config.slugifyOpts, {locale: localeId});

		let pageOutPath = utils.pathMake(
			slugify(this.config.outPath, slugOpts),
			localeId,
			slugify(pagePathRel, slugOpts),
			slugify(pageId, slugOpts) + EXT_HTML,
		);

		if (this.hasBuildConflict(ITEM_TYPE_PAGE, pagePath, pageOutPath)) {
			return;
		}

		let pageStat = fs.statSync(pagePath);
		let outStat = fs.statSync(pageOutPath, {throwIfNoEntry: false});

		let pageModTime = pageStat.mtimeMs;
		let outModTime = outStat?.mtimeMs ?? 0.0;

		if (!force && pageModTime <= outModTime) {
			return;
		}

		fs.writeFileSync(pageOutPath, pageHtml);
	}

	buildPages(buildOpts) {
		let pagesStat = fs.statSync(this.config.pagesPath, {throwIfNoEntry: false});

		if (!pagesStat || !pagesStat.isDirectory()) {
			inform.warn(`pages directory <path|${this.config.pagesPath}> not found. No pages will be built.`);
			return;
		}

		let entries = fs.readdirSync(this.config.pagesPath, {withFileTypes: true, recursive: true});

		for (let entry of entries) {
			let entryPath = path.join(entry.parentPath, entry.name);

			if (!entry.isFile() || !entryPath.endsWith(EXT_TEMPLATE)) {
				continue;
			}

			let pageContent = utils.fileRead(entryPath);

			for (let localeId of Object.keys(this.locales)) {
				this.#buildPage(entryPath, localeId, pageContent, force);
			}
		}
	}

	minifyJs(srcPath, codeStr) {
		let {code} = swc.minifySync(codeStr, this.config.jsMinifyOpts);

		return code;
	}

	minifyCss(srcPath, codeStr) {
		let {code} = lightningcss.transform({
			filename: srcPath,
			code: Buffer.from(codeStr),
			minify: true,
		});

		return code;
	}

	buildAssets(buildOpts) {
		let assetsStat = fs.statSync(this.config.assetsPath, {throwIfNoEntry: false});

		if (!assetsStat || !assetsPath.isDirectory()) {
			inform.warn(`assets directory <path|${this.config.assetsPath}> not found. No assets will be built.`);
			return;
		}

		fs.cpSync(this.config.assetsPath, this.config.outPath, {
			recursive: true,
			filter: (srcPath, destPath) => {
				let srcShort = utils.pathMake(srcPath);
				let destShort = utils.pathMake(destPath);

				let srcStat = fs.statSync(srcShort);

				if (stat.isDirectory()) {
					return true;
				}

				if (this.hasBuildConflict(ITEM_TYPE_ASSET, srcShort, destShort)) {
					return false;
				}

				if (!buildOpts.overrideAssets && !buildOpts.overrideItems.includes(srcShort)) {
					let destStat = fs.statSync(destShort, {throwIfNoEntry: false});

					let srcModTime = srcStat.mtimeMs;
					let destModTime = destStat?.mtimeMs ?? 0.0;

					if (srcModTime <= destModTime) {
						return;
					}
				}

				inform.info(`built asset <path|${srcShort}> to <path|${destShort}>.`);
				
				return true;
			},
		});
	}

	buildStatic(buildOpts) {
		let staticStat = fs.statSync(this.config.staticPath, {throwIfNoEntry: false});

		if (!staticStat || !staticStat.isDirectory()) {
			inform.warn(`static files directory <path|${this.config.staticPath}> not found. No static files will be built.`);
			return;
		}

		fs.cpSync(this.config.staticPath, this.config.outPath, {
			recursive: true,
			filter: (srcPath, destPath) => {
				let srcShort = utils.pathMake(srcPath);
				let destShort = utils.pathMake(destPath);

				let srcStat = fs.statSync(srcShort);

				if (srcStat.isDirectory()) {
					return true;
				}

				if (this.hasBuildConflict(ITEM_TYPE_STATIC, srcShort, destShort)) {
					return false;
				}

				if (!buildOpts.overrideStatic && !buildOpts.overrideItems.includes(srcShort)) {
					let destStat = fs.statSync(destShort, {throwIfNoEntry: false});

					let srcModTime = srcStat.mtimeMs;
					let destModTime = destStat?.mtimeMs ?? 0.0;

					if (srcModTime <= destModTime) {
						return;
					}
				}

				let destExt = utils.pathExt(destShort);

				let minifyFunc;

				switch (destExt) {
				case EXT_JS:
					minifyFunc = this.minifyJs.bind(this);
					break;
				case EXT_CSS:
					minifyFunc = this.minifyCss.bind(this);
					break;
				}

				if (minifyFunc) {
					let content = fs.readFileSync(srcShort, {encoding: "utf8"});
					let contentMinified = minifyFunc(srcShort, content);

					fs.writeFileSync(destShort, contentMinified);
				}

				inform.info(`built static file <path|${srcShort}> to <path|${destShort}>.`);

				return !minifyFunc;
			},
		});
	}

	// buildOpts:
	// * overrideDocs (boolean): write documents even if they haven't been updated.
	// * overrideAssets (boolean): write assets even if they haven't been updated.
	// * overrideStatic (boolean): write static files even if they haven't been updated.
	// * overrideItems (string[]): list of source paths to write even if they haven't been
	//   updated.
	// * rootPath (type): desc
	async buildSite(buildOpts) {
		buildOpts.overrideItems ??= [];
		buildOpts.overrideItems = buildOpts.overrideItems.map(
			(itemPath) => utils.pathMake(itemPath)
		);

		this.parseSiteConfig(buildOpts);
		this.parseLocales(buildOpts);

		let templatesStat = fs.statSync(this.config.templatesPath, {throwIfNoEntry: false});

		if (!templatesStat || !templatesStat.isDirectory()) {
			inform.warn(`templates directory <path|${this.config.templatesPath}> not found. No documents will be built.`);
		} else {
			let docsStaged = await this.stageDocs(buildOpts);

			if (docsStaged) {
				await this.buildStagedDocs(buildOpts);
			}
		}

		this.buildPages(buildOpts);
		this.buildAssets(buildOpts);
		this.buildStatic(buildOpts);
	}
}
