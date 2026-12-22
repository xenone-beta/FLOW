# Сборка FLOW

Для Windows x64 нужны Git, rustup, Visual Studio Build Tools с C++ x64, Windows SDK с DXC, Node.js 24 и pnpm 11. В PowerShell из чистого Git checkout с коммитом выполните

    ./scripts/build-release.ps1 -SkipInstaller

Готовый ZIP и SHA256SUMS.txt появятся в dist. В GitHub Actions откройте FLOW Windows Alpha → Run workflow. Изменения версии в launcher/package.json или проверок в pcsetup.rs на main также запускают сборку.

Для проверки интерфейса в launcher выполните pnpm install --frozen-lockfile, pnpm build и pnpm test. Нативные операции требуют Tauri.
