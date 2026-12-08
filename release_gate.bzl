"""A small, dependency-free test of a checked-in deployment approval flag."""

def _release_gate_test_impl(ctx):
    runner = ctx.actions.declare_file(ctx.label.name + ".sh")
    ctx.actions.write(
        output = runner,
        content = """#!/usr/bin/env bash
set -eu
state_file="${TEST_SRCDIR}/${TEST_WORKSPACE}/%s"
state=$(cat "$state_file")
if [ "$state" != ready ]; then
  printf 'Release blocked: release-state.txt must contain ready. Observed: %%s\\n' "$state" >&2
  exit 1
fi
printf 'Release gate passed.\\n'
""" % ctx.file.state.short_path,
        is_executable = True,
    )
    return [DefaultInfo(
        executable = runner,
        runfiles = ctx.runfiles(files = [ctx.file.state]),
    )]

release_gate_test = rule(
    implementation = _release_gate_test_impl,
    attrs = {"state": attr.label(allow_single_file = True, mandatory = True)},
    test = True,
)
