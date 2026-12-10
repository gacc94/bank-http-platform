import type { Rule, SchematicContext, Tree } from '@angular-devkit/schematics';

import { patchAppConfigProviders } from './provider-patcher';
import type { NgAddSchema } from './schema';
import { resolveAppConfigPath, resolveTargetProject } from './workspace';

const DEFAULT_BASE_URL = 'http://localhost:3001/api';

/**
 * Angular CLI `ng add @bank-http/angular` schematic.
 *
 * Registers `provideHttpPlatform(...)` (and optionally `withHttpRetry(...)`) in
 * the target standalone application's `app.config.ts` without adding runtime
 * schematic dependencies to the published library.
 */
export function ngAdd(options: NgAddSchema = {}): Rule {
    return (tree: Tree, context: SchematicContext): Tree => {
        const baseUrl = options.baseUrl?.trim() || DEFAULT_BASE_URL;
        const withRetry = options.withRetry ?? true;
        const timeoutMs = options.timeoutMs;

        const project = resolveTargetProject(tree, options.project);
        if (!project) {
            const targetHint = options.project
                ? `Project "${options.project}" was not found in angular.json.`
                : 'Could not locate an Angular application project in angular.json.';
            context.logger.warn(
                `${targetHint} Register provideHttpPlatform({ baseUrl: '${baseUrl}' }) manually in your ApplicationConfig providers.`,
            );
            return tree;
        }

        const appConfigPath = resolveAppConfigPath(tree, project);
        if (!appConfigPath) {
            context.logger.warn(
                `Could not locate a standalone app.config.ts for project "${project.name}". Register provideHttpPlatform({ baseUrl: '${baseUrl}' }) manually in your root providers.`,
            );
            return tree;
        }

        const original = tree.read(appConfigPath)?.toString('utf8');
        if (original === undefined) {
            return tree;
        }

        const result = patchAppConfigProviders(original, {
            baseUrl,
            timeoutMs,
            withRetry,
        });

        if (result.status === 'already-configured') {
            context.logger.info(
                `@bank-http/angular is already configured in ${appConfigPath}. Skipping provider registration.`,
            );
            return tree;
        }

        if (result.status === 'providers-not-found') {
            context.logger.warn(
                `Could not find a "providers: [...]" array in ${appConfigPath}. Register provideHttpPlatform({ baseUrl: '${baseUrl}' }) manually.`,
            );
            return tree;
        }

        tree.overwrite(appConfigPath, result.content);
        context.logger.info(
            `Registered provideHttpPlatform(${withRetry ? 'config, withHttpRetry(...)' : 'config'}) in ${appConfigPath}.`,
        );
        return tree;
    };
}
