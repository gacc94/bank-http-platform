import { resolve } from 'node:path';

import { Tree } from '@angular-devkit/schematics';
import { SchematicTestRunner, UnitTestTree } from '@angular-devkit/schematics/testing';
import { describe, expect, it } from 'vitest';

const COLLECTION_PATH = resolve(import.meta.dirname, '../../dist/schematics/collection.json');

const DEFAULT_MAIN_TS = `import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
`;

const DEFAULT_APP_CONFIG_TS = `import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
  ],
};
`;

function createAngularWorkspaceTree(
    overrides: {
        readonly angularJson?: Record<string, unknown>;
        readonly mainTs?: string;
        readonly appConfigPath?: string;
        readonly appConfigTs?: string;
    } = {},
): UnitTestTree {
    const tree = new UnitTestTree(Tree.empty());
    const angularJson = overrides.angularJson ?? {
        version: 1,
        projects: {
            'demo-app': {
                projectType: 'application',
                root: '',
                sourceRoot: 'src',
                architect: {
                    build: {
                        options: {
                            browser: 'src/main.ts',
                        },
                    },
                },
            },
        },
    };
    tree.create('angular.json', JSON.stringify(angularJson, null, 2));
    tree.create('src/main.ts', overrides.mainTs ?? DEFAULT_MAIN_TS);
    if (overrides.appConfigTs !== undefined) {
        tree.create(overrides.appConfigPath ?? 'src/app/app.config.ts', overrides.appConfigTs);
    } else {
        tree.create(overrides.appConfigPath ?? 'src/app/app.config.ts', DEFAULT_APP_CONFIG_TS);
    }
    return tree;
}

describe('ng-add schematic (@bank-http/angular)', () => {
    it('registers provideHttpPlatform and withHttpRetry in standalone app.config.ts with defaults', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const tree = createAngularWorkspaceTree();

        const result = await runner.runSchematic('ng-add', {}, tree);

        expect(result.readText('src/app/app.config.ts')).toBe(
            `import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { provideHttpPlatform, withHttpRetry } from '@bank-http/angular';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpPlatform(
      {
        baseUrl: 'http://localhost:3001/api',
        timeoutMs: 10000,
      },
      withHttpRetry({ maxAttempts: 2, baseDelayMs: 300 }),
    ),
  ],
};
`,
        );
    });

    it('configures custom baseUrl and timeoutMs without withHttpRetry when withRetry is false', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const tree = createAngularWorkspaceTree();

        const result = await runner.runSchematic(
            'ng-add',
            { baseUrl: 'https://bff.bank.internal/api', timeoutMs: 8000, withRetry: false },
            tree,
        );

        expect(result.readText('src/app/app.config.ts')).toBe(
            `import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { provideHttpPlatform } from '@bank-http/angular';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpPlatform({
      baseUrl: 'https://bff.bank.internal/api',
      timeoutMs: 8000,
    }),
  ],
};
`,
        );
    });

    it('is idempotent when executed multiple times on an already-configured app.config.ts', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const tree = createAngularWorkspaceTree();
        const firstPass = await runner.runSchematic('ng-add', {}, tree);
        const firstContent = firstPass.readText('src/app/app.config.ts');

        const secondPass = await runner.runSchematic('ng-add', {}, firstPass);

        expect(secondPass.readText('src/app/app.config.ts')).toBe(firstContent);
    });

    it('handles an empty providers array in app.config.ts', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const emptyConfig = `import { ApplicationConfig } from '@angular/core';

export const appConfig: ApplicationConfig = {
  providers: [],
};
`;
        const tree = createAngularWorkspaceTree({ appConfigTs: emptyConfig });

        const result = await runner.runSchematic('ng-add', { withRetry: false }, tree);

        expect(result.readText('src/app/app.config.ts')).toBe(
            `import { ApplicationConfig } from '@angular/core';
import { provideHttpPlatform } from '@bank-http/angular';

export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpPlatform({
      baseUrl: 'http://localhost:3001/api',
      timeoutMs: 10000,
    }),
  ],
};
`,
        );
    });

    it('handles single-line providers arrays without trailing commas', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const inlineConfig = `import { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';

export const appConfig: ApplicationConfig = {
  providers: [provideRouter([])],
};
`;
        const tree = createAngularWorkspaceTree({ appConfigTs: inlineConfig });

        const result = await runner.runSchematic('ng-add', { withRetry: false }, tree);

        expect(result.readText('src/app/app.config.ts')).toContain(
            `  providers: [\n    provideRouter([]),\n    provideHttpPlatform({\n`,
        );
    });

    it('merges symbols into an existing @bank-http/angular import instead of duplicating it', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const preImported = `import { ApplicationConfig } from '@angular/core';
import { withHttpInterceptors } from '@bank-http/angular';

export const appConfig: ApplicationConfig = {
  providers: [],
};
`;
        const tree = createAngularWorkspaceTree({ appConfigTs: preImported });

        const result = await runner.runSchematic('ng-add', { withRetry: true }, tree);

        expect(result.readText('src/app/app.config.ts')).toContain(
            `import { withHttpInterceptors, provideHttpPlatform, withHttpRetry } from '@bank-http/angular';`,
        );
    });

    it('targets the explicitly selected project in a multi-project angular.json', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const tree = new UnitTestTree(Tree.empty());
        tree.create(
            'angular.json',
            JSON.stringify({
                version: 1,
                projects: {
                    'shared-lib': {
                        projectType: 'library',
                        root: 'projects/shared-lib',
                        sourceRoot: 'projects/shared-lib/src',
                    },
                    'portal-app': {
                        projectType: 'application',
                        root: 'projects/portal-app',
                        sourceRoot: 'projects/portal-app/src',
                        architect: { build: { options: { browser: 'projects/portal-app/src/main.ts' } } },
                    },
                },
            }),
        );
        tree.create('projects/portal-app/src/main.ts', DEFAULT_MAIN_TS);
        tree.create('projects/portal-app/src/app/app.config.ts', DEFAULT_APP_CONFIG_TS);

        const result = await runner.runSchematic('ng-add', { project: 'portal-app', withRetry: false }, tree);

        expect(result.readText('projects/portal-app/src/app/app.config.ts')).toContain('provideHttpPlatform({');
    });

    it('escapes quotes in baseUrl to prevent code injection into app.config.ts', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const tree = createAngularWorkspaceTree();

        const result = await runner.runSchematic(
            'ng-add',
            { baseUrl: "https://api.bank.test/'injected", withRetry: false },
            tree,
        );

        expect(result.readText('src/app/app.config.ts')).toContain("baseUrl: 'https://api.bank.test/\\'injected',");
    });

    it('leaves the tree intact without throwing when angular.json is absent', async () => {
        const runner = new SchematicTestRunner('@bank-http/angular', COLLECTION_PATH);
        const tree = new UnitTestTree(Tree.empty());
        tree.create('src/app/app.config.ts', DEFAULT_APP_CONFIG_TS);

        const result = await runner.runSchematic('ng-add', {}, tree);

        expect(result.readText('src/app/app.config.ts')).toBe(DEFAULT_APP_CONFIG_TS);
    });
});
