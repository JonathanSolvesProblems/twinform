#!/usr/bin/env sh
# Public ServiceNow applications used as test catalogs. They carry no licence, so they are
# fetched, not redistributed. Pinned by commit so every result in results/ is reproducible.
set -e
mkdir -p data/fixtures
fetch() { # repo commit
  dir="data/fixtures/$(echo "$1" | tr '/' '_')"
  [ -d "$dir/.git" ] || git clone -q "https://github.com/$1" "$dir"
  git -C "$dir" fetch -q --depth 1 origin "$2" 2>/dev/null || true
  git -C "$dir" checkout -q "$2"
}
fetch CBIIT/Tissue-Resource-Request 40b2a2c77f679b36f9beb9fcc387e963b182002f
fetch platform-experience/sample-app-loan-process 301c812a0878b411b4c7d411fbabdee64d1f9ac6
# Found 4 Dec 2026 with: gh search code "catalog_script_client" --extension xml (every public
# repository with catalog client scripts in the first 100 results). Three were left out:
# userhas404d/terrasnow-enterprise-scoped-app (its 402 variables name no item in the repository),
# pipibapi1/servicenow-cat-item-save-as-template (no catalog item), and musheer3369/rportal
# (the same application, same sys_app id, as musheer3369/ricohportal).
fetch testscopeuser/cmpblueprints 7c78ef30830f647a10fcd0ce2540a3b6e64f3dab
fetch musheer3369/ricohportal 7951361579ad620e635d0844d020b216142ed2c1
fetch jamesnyika/storefront 13ca499157d7f134e8dd60754f8074f90824f2e0
fetch manojnarahari/HP-Prototyping 81ac31490a7f3505e55f6c2378de77ed9533dd42
fetch ServiceNowDevProgram/Plants 1758d0e99bc1e0e243644c4431c98b299c4e5135
fetch platform-experience/employee-recognition-backend 5102a469533da6a780e70da00b5a5c9d908b3a2e
fetch platform-experience/x_pisn_mnfctops 143800ed8f5bd8dee23dbb5c7bfc2d50059fd2c9
fetch platform-experience/bsmc 7952b3fe3f88a9b21cbec9ecec4bb8375994a648
