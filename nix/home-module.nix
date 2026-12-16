# Home Manager module: back a Garden archive up on a timer, as yourself.
#
#   imports = [ inputs.garden.homeModules.default ];
#
#   services.garden-backup = {
#     enable = true;
#     destination = "${config.home.homeDirectory}/garden/backups";
#   };
#
# The same backup as the NixOS module (./module.nix), set up in the user's
# own session, so it needs no rights on the machine and works where the
# system is not NixOS. A user's timers run while that user is logged in;
# for a machine that should back up with nobody there, use the NixOS
# module, or turn on lingering for the user (`loginctl enable-linger`).
self:
{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.garden-backup;

  # One argument of a systemd command line: quoted, with the characters
  # systemd would read as its own made literal.
  execArg =
    arg:
    ''"${
      lib.replaceStrings [ "\\" "\"" "%" "$" ] [ "\\\\" "\\\"" "%%" "$$" ] (toString arg)
    }"'';
in
{
  options.services.garden-backup = {
    enable = lib.mkEnableOption "backing your Garden archive up on a timer";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.garden-cli;
      defaultText = lib.literalExpression "inputs.garden.packages.\${system}.garden-cli";
      description = "The package that provides the `garden` command.";
    };

    destination = lib.mkOption {
      type = lib.types.path;
      example = lib.literalExpression ''"''${config.home.homeDirectory}/garden/backups"'';
      description = ''
        The folder the backup is written to: copies of the database under
        `database/`, the media under `media/`, and a `manifest.json`. A
        folder on the same disk as the archive protects against mistakes;
        to protect against losing the disk, it should be on another one.
      '';
    };

    dataDir = lib.mkOption {
      type = lib.types.path;
      default = "${config.xdg.dataHome}/com.garden.app";
      defaultText = lib.literalExpression ''"''${config.xdg.dataHome}/com.garden.app"'';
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
        {manpage}`systemd.time(7)`). A run missed while you were logged out
        or the machine was off is made up afterwards.
      '';
    };

    requireMount = lib.mkOption {
      type = lib.types.nullOr lib.types.path;
      default = null;
      example = "/media/ada/backup";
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
      (lib.hm.assertions.assertPlatform "services.garden-backup" pkgs lib.platforms.linux)
    ];

    # On the path too, for `garden --help` and restoring by hand.
    home.packages = [ cfg.package ];

    systemd.user.services.garden-backup = {
      Unit = {
        Description = "Back up the Garden archive";
        # Nothing to do until the app has made an archive.
        ConditionPathExists = "${cfg.dataDir}/garden.db";
      }
      // lib.optionalAttrs (cfg.requireMount != null) {
        AssertPathIsMountPoint = cfg.requireMount;
      };

      Service = {
        Type = "oneshot";
        ExecStart = lib.concatMapStringsSep " " execArg [
          (lib.getExe cfg.package)
          "backup"
          cfg.destination
          "--data-dir"
          cfg.dataDir
          "--keep"
          cfg.keep
        ];

        # Stay out of the way of whatever else the machine is doing.
        Nice = 10;
        IOSchedulingClass = "idle";
      };
    };

    systemd.user.timers.garden-backup = {
      Unit.Description = "Back up the Garden archive";
      Timer = {
        OnCalendar = cfg.startAt;
        Persistent = true;
        RandomizedDelaySec = "10m";
      };
      Install.WantedBy = [ "timers.target" ];
    };
  };
}
