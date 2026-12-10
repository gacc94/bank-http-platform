import type { Tree } from '@angular-devkit/schematics';

interface AngularBuildOptions {
    readonly browser?: string;
    readonly main?: string;
}

interface AngularProjectDefinition {
    readonly projectType?: string;
    readonly root?: string;
    readonly sourceRoot?: string;
    readonly architect?: {
        readonly build?: {
            readonly options?: AngularBuildOptions;
        };
    };
}

interface AngularWorkspaceJson {
    readonly defaultProject?: string;
    readonly projects?: Record<string, AngularProjectDefinition>;
}

export interface ResolvedAngularProject {
    readonly name: string;
    readonly definition: AngularProjectDefinition;
}

const APP_CONFIG_IMPORT_RE = /import\s*\{[^}]*\bappConfig\b[^}]*\}\s*from\s*['"]([^'"]+)['"]/;

function normalizePosixPath(path: string): string {
    const parts = path.split('/');
    const resolved: string[] = [];
    for (const part of parts) {
        if (!part || part === '.') {
            continue;
        }
        if (part === '..') {
            resolved.pop();
        } else {
            resolved.push(part);
        }
    }
    return resolved.join('/');
}

function dirnamePosix(filePath: string): string {
    const lastSlash = filePath.lastIndexOf('/');
    return lastSlash === -1 ? '' : filePath.slice(0, lastSlash);
}

/**
 * Reads `angular.json` from the virtual schematic tree and resolves the target
 * application project (explicit `projectName`, `defaultProject`, or first
 * `projectType: 'application'` project).
 */
export function resolveTargetProject(tree: Tree, projectName?: string): ResolvedAngularProject | undefined {
    const raw = tree.read('angular.json');
    if (!raw) {
        return undefined;
    }

    let workspace: AngularWorkspaceJson;
    try {
        workspace = JSON.parse(raw.toString('utf8')) as AngularWorkspaceJson;
    } catch {
        return undefined;
    }

    const projects = workspace.projects;
    if (!projects || typeof projects !== 'object') {
        return undefined;
    }

    if (projectName) {
        const explicit = projects[projectName];
        return explicit ? { name: projectName, definition: explicit } : undefined;
    }

    if (workspace.defaultProject && projects[workspace.defaultProject]) {
        return {
            name: workspace.defaultProject,
            definition: projects[workspace.defaultProject]!,
        };
    }

    const entries = Object.entries(projects);
    const firstApp = entries.find(([, def]) => def.projectType === 'application');
    if (firstApp) {
        return { name: firstApp[0], definition: firstApp[1] };
    }

    const first = entries[0];
    return first ? { name: first[0], definition: first[1] } : undefined;
}

/**
 * Resolves the standalone `app.config.ts` path for an Angular application project
 * by inspecting `main.ts` first, falling back to `<sourceRoot>/app/app.config.ts`.
 */
export function resolveAppConfigPath(tree: Tree, project: ResolvedAngularProject): string | undefined {
    const buildOptions = project.definition.architect?.build?.options;
    const entryFile = buildOptions?.browser ?? buildOptions?.main;

    if (entryFile && tree.exists(entryFile)) {
        const mainContent = tree.read(entryFile)?.toString('utf8') ?? '';
        const importMatch = APP_CONFIG_IMPORT_RE.exec(mainContent);
        const specifier = importMatch?.[1];
        if (specifier?.startsWith('.')) {
            const baseDir = dirnamePosix(entryFile);
            const rawTarget = baseDir ? `${baseDir}/${specifier}` : specifier;
            const normalized = normalizePosixPath(rawTarget);
            const candidate = normalized.endsWith('.ts') ? normalized : `${normalized}.ts`;
            if (tree.exists(candidate)) {
                return candidate;
            }
        }
    }

    const sourceRoot =
        project.definition.sourceRoot ?? (project.definition.root ? `${project.definition.root}/src` : 'src');
    const fallback = normalizePosixPath(`${sourceRoot}/app/app.config.ts`);
    return tree.exists(fallback) ? fallback : undefined;
}
