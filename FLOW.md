# Сборка FLOW

Для Windows x64 нужны Git, rustup, Visual Studio Build Tools с C++ x64, Windows SDK с DXC, Node.js 24 и pnpm 11. В PowerShell из чистого Git checkout с коммитом выполните

    ./scripts/build-release.ps1 -SkipInstaller

Готовый ZIP и SHA256SUMS.txt появятся в dist. В GitHub Actions откройте FLOW Windows Alpha → Run workflow. Изменения версии в launcher/package.json или проверок в pcsetup.rs на main также запускают сборку.

Для проверки интерфейса в launcher выполните pnpm install --frozen-lockfile, pnpm build и pnpm test. Нативные операции требуют Tauri.

## Автоматический выпуск

Измените версию в манифестах и lock-файлах, добавьте первой секцию с этой версией в CHANGELOG.md. После попадания изменения launcher/package.json в main сборка проверяет ZIP и запускает тесты. Отдельная задача release публикует предварительный выпуск с тегом vX.Y.Z-alpha, описанием из текущей секции, архивом и SHA256SUMS.txt. Существующий выпуск остаётся без изменений. Для повторной попытки используйте Run workflow на main.
