# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import importlib
import json

from taskgraph.transforms.base import TransformSequence

from gecko_taskgraph.transforms.repackage_routes import transforms as repackage_routes_transforms

transforms = TransformSequence()

@transforms.add
def rewrite_shipping_product(config, jobs):
    for job in jobs:
        if "enterprise-repack" in config.kind:
            job["shipping-product"] = config.config["task-defaults"]["shipping-product"]
        elif "enterprise" in config.params["project"] and "shipping-product" in job:
            job["shipping-product"] = config.params["release_product"]
        yield job

@transforms.add
def rewrite_run_on_projects(config, jobs):
    for job in jobs:
        if "enterprise-repack" in config.kind:
            job["run-on-projects"] = config.config["task-defaults"]["run-on-projects"]
        elif "enterprise" in config.params["project"] and "run-on-projects" in job:
            job["run-on-projects"] = config.params["project"]
        yield job


@transforms.add
def add_enterprise_mar_signing_index(config, jobs):
    for job in jobs:
        if config.kind.startswith("mar-signing") and "enterprise" in config.params["project"]:
            # type and job-name filled in by transforms
            job.setdefault("index", {})["product"] = "thunderbird"
        yield job


@transforms.add
def rewrite_mozharness_configs(config, jobs):
    for job in jobs:
        if "enterprise-repack-repackage" in config.kind:
            job["mozharness"]["comm-checkout"] = True
            job["mozharness"]["config-paths"] = config.config["task-defaults"]["mozharness"]["config-paths"]
        elif "enterprise-repack" in config.kind:
            job["run"]["comm-checkout"] = True
            job.setdefault("worker", {}).setdefault("env", {}).update(
                config.config["task-defaults"]["worker"]["env"]
            )
        yield job


@transforms.add
def maybe_repackage_routes(config, jobs):
    if "enterprise" in config.params["project"]:
        yield from repackage_routes_transforms(config, jobs)
    else:
        yield from jobs


@transforms.add
def rewrite_shipping_phase(config, jobs):
    for job in jobs:
        if "enterprise" in config.params["project"]:
            if job.get("shipping-phase"):
                job["shipping-phase"] = "build"
            elif job.get("attributes", {}).get("shipping-phase"):
                job["attributes"]["shipping-phase"] = "build"
            elif job.get("attributes", {}).get("shipping_phase"):
                job["attributes"]["shipping_phase"] = "build"
        yield job


@transforms.add
def remove_enterprise_tests(config, jobs):
    for job in jobs:
        if "test" in config.kind and "enterprise" not in config.params["project"] and "enterprise" in job["test-platform"]:
            continue
        yield job


@transforms.add
def remove_enterprise_builds(config, jobs):
    for job in jobs:
        if "build" in config.kind and "enterprise" not in config.params["project"] and "enterprise" in job.get("attributes", {}).get("build_platform"):
            continue
        yield job

@transforms.add
def remove_enterprise_complete(config, jobs):
    for job in jobs:
        if "complete" in config.kind and "enterprise" not in config.params["project"] and "enterprise" in job["name"]:
            continue
        yield job


def maybe_add_dep(job, dep):
    if dep not in job["fetches"]["toolchain"]:
        job["fetches"]["toolchain"].append(dep)


@transforms.add
def add_tbrust_vendor(config, jobs):
    for job in jobs:
        if "enterprise" in config.params["project"]:
            if (config.kind == "build" or "l10n" in config.kind) and "enterprise" in job["name"]:
                job["run"].setdefault("extra-config", {})["tbrust_vendor"] = True

                has_tbrust_vendor = "tbrust-vendor" in job["run"]["actions"]
                if not has_tbrust_vendor:
                    job["run"]["actions"] = ["tbrust-vendor"] + job["run"]["actions"]

                    maybe_add_dep(job, "linux64-cargo-vet")

                    if "l10n" in config.kind:
                        maybe_add_dep(job, "linux64-node")
                        maybe_add_dep(job, "linux64-rust")

        yield job


def _override(dest, source):
    for key, value in source.items():
        if isinstance(value, dict) and isinstance(dest.get(key), dict):
            _override(dest[key], value)
        else:
            dest[key] = value


@transforms.add
def override_with_task_defaults(config, jobs):
    """Override the Firefox Enterprise reference tasks with the kind's
    task-defaults. Unlike the task-defaults merge, lists are replaced rather
    than appended to."""
    overrides = config.config.get("task-defaults", {})
    for job in jobs:
        _override(job, overrides)
        yield job


def _firefox_enterprise_transforms(name):
    """Wrap `gecko_taskgraph.transforms.<name>`, which only Firefox Enterprise
    has.

    Kinds import their transforms even when they load no tasks, so a kind
    listing that module directly breaks every Thunderbird graph on top of
    mozilla-central. The wrapper imports it only on enterprise projects.
    """

    def run(config, jobs):
        if "enterprise" not in config.params["project"]:
            yield from jobs
            return
        module = importlib.import_module(f"gecko_taskgraph.transforms.{name}")
        yield from module.transforms(config, jobs)

    run.__name__ = run.__qualname__ = name
    return run


enterprise_oci_registry = _firefox_enterprise_transforms("enterprise_oci_registry")
enterprise_release_definition = _firefox_enterprise_transforms("enterprise_release_definition")
enterprise_repack_mar_signing = _firefox_enterprise_transforms("enterprise_repack_mar_signing")
enterprise_repack_pkg_notarization = _firefox_enterprise_transforms("enterprise_repack_pkg_notarization")
enterprise_repack_pkg_signing = _firefox_enterprise_transforms("enterprise_repack_pkg_signing")


def _raw_prefix(repository, revision):
    raw_base = repository.replace("https://github.com/", "https://raw.githubusercontent.com/")
    return f"{raw_base}/{revision}/"


@transforms.add
def use_comm_repository_in_release_definition(config, jobs):
    """Point the release definition at the comm repository.

    gecko_taskgraph.transforms.enterprise_release_definition takes the source,
    the revision and the in-tree policies URLs from the gecko
    head_repository/head_rev parameters, while Thunderbird's live in the comm
    repository.
    """
    params = config.params
    gecko_prefix = _raw_prefix(params["head_repository"], params["head_rev"])
    comm_prefix = _raw_prefix(params["comm_head_repository"], params["comm_head_rev"])

    def rebase(url):
        if url.startswith(gecko_prefix):
            return comm_prefix + url.removeprefix(gecko_prefix)
        return url

    for job in jobs:
        env = job["worker"]["env"]
        definition = json.loads(env["RELEASE_DEFINITION"]["task-reference"])
        definition["source"] = params["comm_head_repository"]
        definition["revision"] = params["comm_head_rev"]

        policies = definition["policies"]
        policies["policies_schema"] = rebase(policies["policies_schema"])
        policies["ftl_files"] = {
            locale: rebase(url) for locale, url in policies["ftl_files"].items()
        }

        env["RELEASE_DEFINITION"] = {
            "task-reference": json.dumps(definition, separators=(",", ":"))
        }
        yield job
