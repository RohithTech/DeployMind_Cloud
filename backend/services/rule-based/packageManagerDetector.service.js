const JS_LOCKFILE_GROUPS = [
    { manager: "npm", files: ["package-lock.json", "npm-shrinkwrap.json"] },
    { manager: "yarn", files: ["yarn.lock"] },
    { manager: "pnpm", files: ["pnpm-lock.yaml"] },
    { manager: "bun", files: ["bun.lock", "bun.lockb"] }
];

const SUPPORTED_JS_MANAGERS = new Set(["npm", "yarn", "pnpm", "bun"]);

export const parsePackageManagerField = (rawField) => {
    if (typeof rawField !== "string" || !rawField.trim()) {
        return null;
    }

    const cleaned = rawField.trim().toLowerCase();
    const match = cleaned.match(/^([a-z0-9_-]+)(?:@(.+))?$/);
    if (!match) {
        return { name: cleaned, version: null, supported: false };
    }

    return {
        name: match[1],
        version: match[2] || null,
        supported: SUPPORTED_JS_MANAGERS.has(match[1])
    };
};

export const buildInstallCommandForManager = (packageManager, options = {}) => {
    const {
        hasLockfile = false,
        hasRequirementsTxt = false,
        hasMvnw = false,
        hasGradlew = false
    } = options;

    switch (packageManager) {
        case "npm":
            return hasLockfile ? "npm ci" : "npm install";
        case "yarn":
            return hasLockfile ? "yarn install --frozen-lockfile" : "yarn install";
        case "pnpm":
            return hasLockfile ? "pnpm install --frozen-lockfile" : "pnpm install";
        case "bun":
            return hasLockfile ? "bun install --frozen-lockfile" : "bun install";
        case "pip":
            return hasRequirementsTxt ? "pip install -r requirements.txt" : "pip install .";
        case "poetry":
            return "poetry install --no-interaction --no-ansi";
        case "maven":
            return hasMvnw ? "./mvnw clean package -DskipTests" : "mvn clean package -DskipTests";
        case "gradle":
            return hasGradlew ? "./gradlew build -x test" : "gradle build -x test";
        default:
            return null;
    }
};

export const formatRunScriptCommand = (packageManager, scriptName) => {
    if (!scriptName) return null;
    switch (packageManager) {
        case "yarn":
            return scriptName === "start" ? "yarn start" : `yarn ${scriptName}`;
        case "pnpm":
            return scriptName === "start" ? "pnpm start" : `pnpm run ${scriptName}`;
        case "bun":
            return scriptName === "start" ? "bun run start" : `bun run ${scriptName}`;
        case "npm":
        default:
            return scriptName === "start" ? "npm start" : `npm run ${scriptName}`;
    }
};

export const detectPackageManager = (scanResult) => {
    const { manifests, lockfiles } = scanResult;
    const lockSet = new Set(lockfiles.map((l) => l.toLowerCase()));
    const warnings = [];

    // 1. JavaScript / TypeScript projects (package.json present)
    if (manifests.hasPackageJson) {
        const pkg = manifests.packageJson;
        const pkgManagerMeta = parsePackageManagerField(pkg.packageManager);

        if (pkgManagerMeta && !pkgManagerMeta.supported) {
            return {
                packageManager: null,
                hasLockfile: false,
                detectedLockfiles: [...lockfiles],
                installCommand: null,
                conflict: true,
                conflictCode: "UNSUPPORTED_PACKAGE_MANAGER",
                conflictReason: `Unsupported packageManager "${pkg.packageManager}" specified in package.json. Supported Node package managers: npm, yarn, pnpm, bun.`,
                warnings: []
            };
        }

        const matchedGroups = [];
        const conflictingLockfiles = [];

        for (const group of JS_LOCKFILE_GROUPS) {
            const presentInGroup = group.files.filter((f) => lockSet.has(f));
            if (presentInGroup.length > 0) {
                matchedGroups.push({
                    manager: group.manager,
                    files: presentInGroup
                });
                conflictingLockfiles.push(...presentInGroup);
            }
        }

        if (matchedGroups.length > 1) {
            return {
                packageManager: null,
                hasLockfile: true,
                detectedLockfiles: conflictingLockfiles,
                installCommand: null,
                conflict: true,
                conflictCode: "CONFLICTING_LOCKFILES",
                conflictReason: `Conflicting package manager lockfiles detected (${conflictingLockfiles.join(", ")}). Remove extra lockfiles so only one package manager is active.`,
                warnings: [
                    `Conflicting lockfiles found: ${conflictingLockfiles.join(", ")}.`
                ]
            };
        }

        if (matchedGroups.length === 1) {
            const detected = matchedGroups[0].manager;
            if (pkgManagerMeta && pkgManagerMeta.name !== detected) {
                return {
                    packageManager: null,
                    hasLockfile: true,
                    detectedLockfiles: conflictingLockfiles,
                    installCommand: null,
                    conflict: true,
                    conflictCode: "CONFLICTING_PACKAGE_MANAGER_CONFIG",
                    conflictReason: `package.json specifies packageManager "${pkg.packageManager}" but lockfile "${conflictingLockfiles[0]}" belongs to ${detected}.`,
                    warnings: []
                };
            }

            return {
                packageManager: detected,
                hasLockfile: true,
                detectedLockfiles: conflictingLockfiles,
                installCommand: buildInstallCommandForManager(detected, { hasLockfile: true }),
                conflict: false,
                conflictCode: null,
                conflictReason: null,
                warnings
            };
        }

        // No lockfile: use packageManager field or default to npm
        const fallbackManager = pkgManagerMeta ? pkgManagerMeta.name : "npm";
        if (!pkgManagerMeta) {
            warnings.push("No lockfile found; defaulting to npm install. Adding package-lock.json ensures deterministic builds.");
        }

        return {
            packageManager: fallbackManager,
            hasLockfile: false,
            detectedLockfiles: [],
            installCommand: buildInstallCommandForManager(fallbackManager, { hasLockfile: false }),
            conflict: false,
            conflictCode: null,
            conflictReason: null,
            warnings
        };
    }

    // 2. Python projects
    if (manifests.hasPyprojectToml || manifests.hasRequirementsTxt || manifests.hasManagePy) {
        const isPoetry = Boolean(lockSet.has("poetry.lock") || manifests.pyproject?.isPoetry);
        if (isPoetry) {
            return {
                packageManager: "poetry",
                hasLockfile: lockSet.has("poetry.lock"),
                detectedLockfiles: lockSet.has("poetry.lock") ? ["poetry.lock"] : [],
                installCommand: buildInstallCommandForManager("poetry"),
                conflict: false,
                conflictCode: null,
                conflictReason: null,
                warnings
            };
        }

        return {
            packageManager: "pip",
            hasLockfile: false,
            detectedLockfiles: [],
            installCommand: buildInstallCommandForManager("pip", {
                hasRequirementsTxt: manifests.hasRequirementsTxt
            }),
            conflict: false,
            conflictCode: null,
            conflictReason: null,
            warnings: manifests.hasRequirementsTxt
                ? warnings
                : ["No requirements.txt found; verify Python dependencies can be installed cleanly."]
        };
    }

    // 3. Java projects
    if (manifests.hasPomXml && manifests.hasBuildGradle) {
        return {
            packageManager: null,
            hasLockfile: false,
            detectedLockfiles: ["pom.xml", "build.gradle"],
            installCommand: null,
            conflict: true,
            conflictCode: "CONFLICTING_BUILD_TOOLS",
            conflictReason: "Both pom.xml (Maven) and build.gradle (Gradle) exist in the project root.",
            warnings: ["Conflicting Java build tool manifests: pom.xml and build.gradle."]
        };
    }

    if (manifests.hasPomXml) {
        const hasMvnw = Boolean(scanResult.getFile("mvnw"));
        return {
            packageManager: "maven",
            hasLockfile: false,
            detectedLockfiles: [],
            installCommand: buildInstallCommandForManager("maven", { hasMvnw }),
            conflict: false,
            conflictCode: null,
            conflictReason: null,
            warnings
        };
    }

    if (manifests.hasBuildGradle) {
        const hasGradlew = Boolean(scanResult.getFile("gradlew"));
        return {
            packageManager: "gradle",
            hasLockfile: false,
            detectedLockfiles: [],
            installCommand: buildInstallCommandForManager("gradle", { hasGradlew }),
            conflict: false,
            conflictCode: null,
            conflictReason: null,
            warnings
        };
    }

    // 4. Static HTML/CSS/JS without package manager
    return {
        packageManager: null,
        hasLockfile: false,
        detectedLockfiles: [],
        installCommand: null,
        conflict: false,
        conflictCode: null,
        conflictReason: null,
        warnings
    };
};
