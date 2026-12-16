# A NixOS machine with the backup module on, checked in a virtual machine:
# `nix build .#checks.x86_64-linux.backup-module`.
{
  testers,
  module,
  archive,
}:

testers.runNixOSTest {
  name = "garden-backup-module";

  nodes.machine =
    { ... }:
    {
      imports = [ module ];

      users.users.ada = {
        isNormalUser = true;
        uid = 1000;
      };

      services.garden-backup = {
        enable = true;
        user = "ada";
        destination = "/var/backup/garden";
        keep = 2;
      };

      systemd.tmpfiles.rules = [ "d /var/backup/garden 0750 ada users -" ];
    };

  testScript = ''
    import json

    machine.wait_for_unit("multi-user.target")
    data = "/home/ada/.local/share/com.garden.app"
    dest = "/var/backup/garden"

    with subtest("the timer is set, and the command is on the path"):
        machine.succeed("systemctl is-enabled garden-backup.timer")
        machine.succeed("systemctl is-active garden-backup.timer")
        machine.succeed("garden --help | grep -q 'garden backup'")

    with subtest("with no archive yet, a run is skipped and does not fail"):
        machine.succeed("systemctl start garden-backup.service")
        machine.fail(f"test -e {dest}/manifest.json")
        machine.fail("systemctl is-failed garden-backup.service")

    with subtest("with an archive, a run writes a backup as its owner"):
        # Made as the app would make it: by the user, in their own folder.
        machine.succeed(
            f"runuser -u ada -- mkdir -p {data}/media/images",
            f"runuser -u ada -- cp ${archive} {data}/garden.db",
            f"runuser -u ada -- chmod 644 {data}/garden.db",
            f"runuser -u ada -- sh -c 'echo plate > {data}/media/images/plate.jpg'",
        )
        machine.succeed("systemctl start garden-backup.service")
        manifest = json.loads(machine.succeed(f"cat {dest}/manifest.json"))
        assert manifest["format"] == 1, manifest
        assert manifest["blocks"] == 5, manifest
        assert manifest["channels"] == 1, manifest
        assert manifest["media_files"] == 1, manifest
        machine.succeed(f"test -f {dest}/{manifest['database']}")
        machine.succeed(f"cmp {data}/media/images/plate.jpg {dest}/media/images/plate.jpg")
        assert machine.succeed(f"stat -c %U {dest}/manifest.json").strip() == "ada"

    with subtest("only the newest copies of the database are kept"):
        for _ in range(3):
            machine.succeed("sleep 1.1; systemctl start garden-backup.service")
        copies = machine.succeed(f"ls {dest}/database").split()
        assert len(copies) == 2, copies

    with subtest("a run that needs a mount fails when nothing is mounted there"):
        machine.succeed(
            "mkdir -p /run/systemd/system/garden-backup.service.d",
            "printf '[Unit]\\nAssertPathIsMountPoint=/var/backup/garden\\n'"
            " > /run/systemd/system/garden-backup.service.d/mount.conf",
            "systemctl daemon-reload",
        )
        machine.fail("systemctl start garden-backup.service")
  '';
}
