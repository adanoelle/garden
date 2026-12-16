# NixOS module: back a Garden archive up on a timer.
#
#   imports = [ inputs.garden.nixosModules.default ];
#
#   services.garden-backup = {
#     enable = true;
#     user = "ada";
#     destination = "/mnt/backup/garden";
#   };
#
# It runs `garden backup` as the archive's owner, so it needs no more
# rights than that user has. What a backup is, and how to restore one, is
# in docs/adr/003-command-line-tool.md and `garden --help`.
self:
{
  config,
  lib,
  pkgs,
  utils,
  ...
}:

let
  cfg = config.services.garden-backup;
in
{
  options.services.garden-backup = {
    enable = lib.mkEnableOption "backing a Garden archive up on a timer";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.garden-cli;
      defaultText = lib.literalExpression "inputs.garden.packages.\${system}.garden-cli";
      description = "The package that provides the `garden` command.";
    };

    user = lib.mkOption {
      type = lib.types.str;
      example = "ada";
      description = ''
        The user whose archive is backed up. The backup runs as this user,
        who must be able to write to {option}`destination`.
      '';
    };

    destination = lib.mkOption {
      type = lib.types.path;
      example = "/mnt/backup/garden";
      description = ''
        The folder the backup is written to: copies of the database under
        `database/`, the media under `media/`, and a `manifest.json`. To
        protect against losing the disk, it should be on another one.
      '';
    };

    dataDir = lib.mkOption {
      type = lib.types.path;
      default = "${config.users.users.${cfg.user}.home}/.local/share/com.garden.app";
      defaultText = lib.literalExpression ''"''${config.users.users.''${cfg.user}.home}/.local/share/com.garden.app"'';
      description = ''
        The archive's folder. The default is where the desktop app keeps
        it. Until there is an archive in it, the backup is skipped.
      '';
    };

    keep = lib.mkOption {
      type = lib.types.ints.positive;
      default = 14;
      description = ''
        How many copies of the database to keep. With a daily backup, this
        is how many days back a restore can reach. Media files are never
        removed from a backup.
      '';
    };

    startAt = lib.mkOption {
      type = lib.types.str;
      default = "daily";
      example = "*-*-* 13:00:00";
      description = ''
        When the backup runs, as a systemd calendar expression (see
        {manpage}`systemd.time(7)`). A run missed while the machine was off
        is made up when it is next on.
      '';
    };

    requireMount = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      example = "/mnt/backup";
      description = ''
        A folder that must have a filesystem mounted on it for the backup
        to run. Set this when {option}`destination` is on a drive that is
        not always attached: without it, a backup made while the drive is
        away is written to the folder underneath, on the machine's own
        disk. With it, that run fails and says why.
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion = config.users.users ? ${cfg.user};
        message = "services.garden-backup.user: there is no user named '${cfg.user}'.";
      }
    ];

    # On the path too, for `garden --help` and restoring by hand.
    environment.systemPackages = [ cfg.package ];

    systemd.services.garden-backup = {
      description = "Back up the Garden archive of ${cfg.user}";

      unitConfig = {
        # If the destination is on a filesystem the machine knows how to
        # mount, mount it first, and fail if it cannot be.
        RequiresMountsFor = [ cfg.destination ];
        # Nothing to do until the app has made an archive.
        ConditionPathExists = "${cfg.dataDir}/garden.db";
      }
      // lib.optionalAttrs (cfg.requireMount != null) {
        AssertPathIsMountPoint = cfg.requireMount;
      };

      serviceConfig = {
        Type = "oneshot";
        User = cfg.user;
        ExecStart = utils.escapeSystemdExecArgs [
          (lib.getExe cfg.package)
          "backup"
          cfg.destination
          "--data-dir"
          cfg.dataDir
          "--keep"
          (toString cfg.keep)
        ];

        # Stay out of the way of whatever else the machine is doing.
        Nice = 10;
        IOSchedulingClass = "idle";

        # The command reads one folder and writes another, as their owner.
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        RestrictSUIDSGID = true;
        LockPersonality = true;
      };
    };

    systemd.timers.garden-backup = {
      description = "Back up the Garden archive of ${cfg.user}";
      wantedBy = [ "timers.target" ];
      timerConfig = {
        OnCalendar = cfg.startAt;
        Persistent = true;
        RandomizedDelaySec = "10m";
      };
    };
  };
}
